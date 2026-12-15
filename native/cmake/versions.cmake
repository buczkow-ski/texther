# spec: NATIVE_STACK §1, §2, §4.1
# Pinned third-party native dependencies (ONLY whisper.cpp + miniaudio allowed).
# SHA256 values can be verified/updated when bumping pinned release tarballs.

set(TEXTHER_WHISPER_VERSION "1.7.6")
set(TEXTHER_WHISPER_URL "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v${TEXTHER_WHISPER_VERSION}.tar.gz")
set(TEXTHER_WHISPER_SHA256 "166140e9a6d8a36f787a2bd77f8f44dd64874f12dd8359ff7c1f4f9acb86202e")

set(TEXTHER_MINIAUDIO_VERSION "0.11.22")
set(TEXTHER_MINIAUDIO_URL "https://github.com/mackron/miniaudio/archive/refs/tags/${TEXTHER_MINIAUDIO_VERSION}.tar.gz")
set(TEXTHER_MINIAUDIO_SHA256 "bcb07bfb27e6fa94d34da73ba2d5642d4940b208ec2a660dbf4e52e6b7cd492f")
