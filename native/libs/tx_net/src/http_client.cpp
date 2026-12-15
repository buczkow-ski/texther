// spec: NATIVE_STACK §4.5, §7, PLAN §1.6 (WinHTTP HTTPS-only model download client)
#include "tx/net/http_client.hpp"

#include <cstdlib>

#include "tx/base/strings.hpp"

#ifdef _WIN32
#include <windows.h>
#include <winhttp.h>
#endif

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
  if (cancel.requested()) {
    return make_error("CANCELLED", "Download cancelled");
  }

#ifdef _WIN32
  std::string current_url = opts.url;
  for (int redirect_count = 0; redirect_count < 8; ++redirect_count) {
    if (!is_https_url(current_url)) {
      return make_error("FORBIDDEN", "Redirect to non-HTTPS URL refused");
    }
    if (cancel.requested()) return make_error("CANCELLED", "Download cancelled");

    const std::wstring wurl = to_wide(current_url);
    URL_COMPONENTSW uc{};
    uc.dwStructSize = sizeof(uc);
    std::wstring host(wurl.size() + 1, L'\0');
    std::wstring path(wurl.size() + 1, L'\0');
    uc.lpszHostName = host.data();
    uc.dwHostNameLength = static_cast<DWORD>(host.size());
    uc.lpszUrlPath = path.data();
    uc.dwUrlPathLength = static_cast<DWORD>(path.size());

    if (!WinHttpCrackUrl(wurl.c_str(), static_cast<DWORD>(wurl.size()), 0, &uc) ||
        uc.nScheme != INTERNET_SCHEME_HTTPS) {
      return make_error("BAD_REQUEST", "Invalid HTTPS URL");
    }
    host.resize(uc.dwHostNameLength);
    path.resize(uc.dwUrlPathLength);
    if (path.empty()) path = L"/";

    HINTERNET session = WinHttpOpen(to_wide(opts.user_agent).c_str(),
                                    WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                    WINHTTP_NO_PROXY_NAME,
                                    WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) return make_error("INTERNAL", "WinHttpOpen failed");
    WinHttpSetTimeouts(session, opts.timeout_ms, opts.timeout_ms, opts.timeout_ms, opts.timeout_ms);

    HINTERNET connect = WinHttpConnect(session, host.c_str(), uc.nPort, 0);
    if (!connect) {
      WinHttpCloseHandle(session);
      return make_error("INTERNAL", "WinHttpConnect failed");
    }

    HINTERNET request = WinHttpOpenRequest(connect, L"GET", path.c_str(), nullptr,
                                           WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                           WINHTTP_FLAG_SECURE);
    if (!request) {
      WinHttpCloseHandle(connect);
      WinHttpCloseHandle(session);
      return make_error("INTERNAL", "WinHttpOpenRequest failed");
    }

    // Disable automatic redirects so we explicitly validate https:// on every hop
    DWORD redir_policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(request, WINHTTP_OPTION_REDIRECT_POLICY, &redir_policy, sizeof(redir_policy));

    if (opts.resume_from_byte > 0) {
      const std::wstring range = L"Range: bytes=" + std::to_wstring(opts.resume_from_byte) + L"-";
      WinHttpAddRequestHeaders(request, range.c_str(), static_cast<DWORD>(range.size()), WINHTTP_ADDREQ_FLAG_ADD);
    }

    const BOOL sent = WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0,
                                         WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
                      WinHttpReceiveResponse(request, nullptr);
    if (!sent) {
      WinHttpCloseHandle(request);
      WinHttpCloseHandle(connect);
      WinHttpCloseHandle(session);
      return make_error("INTERNAL", "HTTPS request failed");
    }

    DWORD status = 0;
    DWORD status_sz = sizeof(status);
    WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &status_sz, WINHTTP_NO_HEADER_INDEX);

    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
      DWORD loc_len = 0;
      WinHttpQueryHeaders(request, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX,
                          nullptr, &loc_len, WINHTTP_NO_HEADER_INDEX);
      std::wstring wloc(loc_len / sizeof(wchar_t) + 1, L'\0');
      if (loc_len > 0 && WinHttpQueryHeaders(request, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX,
                                             wloc.data(), &loc_len, WINHTTP_NO_HEADER_INDEX)) {
        while (!wloc.empty() && wloc.back() == L'\0') wloc.pop_back();
        const std::string loc = trim_ascii(from_wide(wloc));
        std::string origin = "https://" + from_wide(host);
        if (uc.nPort != 0 && uc.nPort != INTERNET_DEFAULT_HTTPS_PORT) {
          origin += ":" + std::to_string(uc.nPort);
        }
        if (starts_with(loc, "//")) {
          current_url = "https:" + loc;
        } else if (!loc.empty() && loc[0] == '/') {
          current_url = origin + loc;
        } else if (loc.find("://") == std::string::npos) {
          std::string cur_path = from_wide(path);
          const auto qpos = cur_path.find('?');
          if (qpos != std::string::npos) cur_path.resize(qpos);
          const auto slash = cur_path.rfind('/');
          const std::string base_dir = (slash != std::string::npos) ? cur_path.substr(0, slash + 1) : "/";
          current_url = origin + base_dir + loc;
        } else {
          current_url = loc;
        }
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        continue;
      }
      WinHttpCloseHandle(request);
      WinHttpCloseHandle(connect);
      WinHttpCloseHandle(session);
      return make_error("INTERNAL", "Redirect missing Location header");
    }

    if (status == 416) {
      WinHttpCloseHandle(request);
      WinHttpCloseHandle(connect);
      WinHttpCloseHandle(session);
      return make_error("RANGE_NOT_SATISFIABLE", "HTTP 416 Range Not Satisfiable");
    }

    if (status != 200 && status != 206) {
      WinHttpCloseHandle(request);
      WinHttpCloseHandle(connect);
      WinHttpCloseHandle(session);
      return make_error("INTERNAL", "Unexpected HTTP status: " + std::to_string(status));
    }

    DownloadSummary summary;
    summary.status_code = static_cast<int>(status);
    summary.resumed = (status == 206);

    wchar_t cl_buf[64]{};
    DWORD cl_sz = sizeof(cl_buf);
    if (WinHttpQueryHeaders(request, WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_HEADER_NAME_BY_INDEX,
                            cl_buf, &cl_sz, WINHTTP_NO_HEADER_INDEX)) {
      summary.content_length = std::wcstoull(cl_buf, nullptr, 10);
    }

    if (opts.on_response) {
      auto hdr_res = opts.on_response(summary.status_code, summary.content_length);
      if (!hdr_res) {
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return hdr_res.error();
      }
    }

    uint8_t buf[65536];
    while (true) {
      if (cancel.requested()) {
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return make_error("CANCELLED", "Download cancelled");
      }
      DWORD avail = 0;
      if (!WinHttpQueryDataAvailable(request, &avail)) {
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return make_error("INTERNAL", "WinHttpQueryDataAvailable failed");
      }
      if (avail == 0) break;
      const DWORD to_read = (avail < sizeof(buf)) ? avail : static_cast<DWORD>(sizeof(buf));
      DWORD read_bytes = 0;
      if (!WinHttpReadData(request, buf, to_read, &read_bytes)) {
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return make_error("INTERNAL", "WinHttpReadData failed");
      }
      if (read_bytes == 0) break;
      summary.bytes_received += read_bytes;
      auto cb_res = on_chunk(std::span<const uint8_t>(buf, read_bytes));
      if (!cb_res) {
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return cb_res.error();
      }
    }

    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);
    return summary;
  }
  return make_error("INTERNAL", "Too many HTTPS redirects");
#else
  (void)on_chunk;
  return make_error("UNSUPPORTED", "HTTPS client unavailable in portable-only build");
#endif
}

} // namespace tx::net
