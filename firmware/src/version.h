#pragma once

// What the app reads from characteristic 4000. The vendor's last release was
// 1.10.0; ours continue from there so that version checks keep working.
#define ZB_VERSION "1.11.0"

// Identifies one build for the failsafe: a new build has to be confirmed anew.
// The stamp is the build time in Unix seconds, set in platformio.ini.
#define ZB_STRINGIFY2(x) #x
#define ZB_STRINGIFY(x) ZB_STRINGIFY2(x)
#define ZB_BUILD_ID ZB_VERSION " " ZB_STRINGIFY(ZB_BUILD_STAMP)
