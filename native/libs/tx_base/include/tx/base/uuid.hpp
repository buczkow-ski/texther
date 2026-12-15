// spec: NATIVE_STACK §2, §9.3
#pragma once

#include <string>

namespace tx {

std::string generate_uuid_v4();
std::string generate_job_id();

} // namespace tx
