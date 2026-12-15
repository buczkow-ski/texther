// spec: NATIVE_STACK §4.5, §7, PLAN §1.6 (macOS NSURLSession ephemeral HTTPS-only download client)
#include "tx/net/http_client.hpp"

#import <Foundation/Foundation.h>

#include <atomic>
#include <mutex>

#include "tx/base/strings.hpp"

@interface TxDownloadDelegate : NSObject <NSURLSessionDataDelegate, NSURLSessionTaskDelegate>
@property (nonatomic, assign) const tx::net::DataChunkCallback* onChunk;
@property (nonatomic, assign) const tx::CancelToken* cancel;
@property (nonatomic, assign) tx::net::DownloadSummary* summary;
@property (nonatomic, assign) tx::Error* errorOut;
@property (nonatomic, assign) bool failed;
@property (nonatomic, strong) dispatch_semaphore_t doneSem;
@end

@implementation TxDownloadDelegate

- (void)URLSession:(NSURLSession*)session
              task:(NSURLSessionTask*)task
willPerformHTTPRedirection:(NSHTTPURLResponse*)response
        newRequest:(NSURLRequest*)request
 completionHandler:(void (^)(NSURLRequest*))completionHandler {
  (void)session;
  (void)response;
  NSString* scheme = request.URL.scheme.lowercaseString;
  if (![scheme isEqualToString:@"https"]) {
    self.failed = true;
    *self.errorOut = tx::make_error("FORBIDDEN", "Redirect to non-HTTPS URL refused");
    [task cancel];
    completionHandler(nil);
    return;
  }
  completionHandler(request);
}

- (void)URLSession:(NSURLSession*)session
          dataTask:(NSURLSessionDataTask*)dataTask
didReceiveResponse:(NSURLResponse*)response
 completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  (void)session;
  NSHTTPURLResponse* http = (NSHTTPURLResponse*)response;
  self.summary->status_code = (int)http.statusCode;
  self.summary->resumed = (http.statusCode == 206);
  if (http.expectedContentLength > 0) {
    self.summary->content_length = (uint64_t)http.expectedContentLength;
  }
  if (http.statusCode != 200 && http.statusCode != 206) {
    self.failed = true;
    *self.errorOut = tx::make_error("INTERNAL", "Unexpected HTTP status: " + std::to_string(http.statusCode));
    [dataTask cancel];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  completionHandler(NSURLSessionResponseAllow);
}

- (void)URLSession:(NSURLSession*)session
          dataTask:(NSURLSessionDataTask*)dataTask
    didReceiveData:(NSData*)data {
  (void)session;
  if (self.cancel->requested()) {
    self.failed = true;
    *self.errorOut = tx::make_error("CANCELLED", "Download cancelled");
    [dataTask cancel];
    return;
  }
  const uint8_t* ptr = static_cast<const uint8_t*>(data.bytes);
  self.summary->bytes_received += data.length;
  auto res = (*self.onChunk)(std::span<const uint8_t>(ptr, data.length));
  if (!res) {
    self.failed = true;
    *self.errorOut = res.error();
    [dataTask cancel];
  }
}

- (void)URLSession:(NSURLSession*)session
              task:(NSURLSessionTask*)task
didCompleteWithError:(NSError*)error {
  (void)session;
  (void)task;
  if (error != nil && !self.failed) {
    self.failed = true;
    const char* msg = error.localizedDescription.UTF8String;
    *self.errorOut = tx::make_error("INTERNAL", msg ? msg : "NSURLSession error");
  }
  dispatch_semaphore_signal(self.doneSem);
}

@end

namespace tx::net {

bool is_https_url(std::string_view url) {
  return starts_with(to_lower_ascii(url), "https://");
}

Result<DownloadSummary> https_download_stream(const DownloadOptions& opts,
                                              const DataChunkCallback& on_chunk,
                                              const CancelToken& cancel) {
  if (!is_https_url(opts.url)) {
    return make_error("FORBIDDEN", "Only https:// URLs are allowed for model downloads");
  }
  @autoreleasepool {
    NSURL* nsurl = [NSURL URLWithString:[NSString stringWithUTF8String:opts.url.c_str()]];
    if (!nsurl) return make_error("BAD_REQUEST", "Invalid URL");

    NSMutableURLRequest* req = [NSMutableURLRequest requestWithURL:nsurl];
    req.timeoutInterval = static_cast<double>(opts.timeout_ms) / 1000.0;
    [req setValue:[NSString stringWithUTF8String:opts.user_agent.c_str()] forHTTPHeaderField:@"User-Agent"];
    if (opts.resume_from_byte > 0) {
      NSString* range = [NSString stringWithFormat:@"bytes=%llu-", opts.resume_from_byte];
      [req setValue:range forHTTPHeaderField:@"Range"];
    }

    NSURLSessionConfiguration* cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    cfg.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;
    cfg.URLCache = nil;

    DownloadSummary summary{};
    Error err{};
    TxDownloadDelegate* del = [[TxDownloadDelegate alloc] init];
    del.onChunk = &on_chunk;
    del.cancel = &cancel;
    del.summary = &summary;
    del.errorOut = &err;
    del.failed = false;
    del.doneSem = dispatch_semaphore_create(0);

    NSOperationQueue* q = [[NSOperationQueue alloc] init];
    q.maxConcurrentOperationCount = 1;
    NSURLSession* session = [NSURLSession sessionWithConfiguration:cfg delegate:del delegateQueue:q];
    NSURLSessionDataTask* task = [session dataTaskWithRequest:req];
    [task resume];

    dispatch_semaphore_wait(del.doneSem, DISPATCH_TIME_FOREVER);
    [session invalidateAndCancel];

    if (del.failed) return err;
    return summary;
  }
}

} // namespace tx::net
