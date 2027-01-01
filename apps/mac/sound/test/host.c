// SPDX-License-Identifier: MIT
// spec/mac/sound.md, "Story: Speak into a call without another maker's program"

#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CFPlugInCOM.h>
#include <dispatch/dispatch.h>
#include <mach/mach_time.h>
#include <math.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <unistd.h>

static const UInt32 selectors[] = {
#include "selectors.h"
};

enum { countOfSound = 'bbct', most = 8192, ring = 65536, anywhere = kAudioObjectPropertyScopeGlobal };
static const Float64 onlyRate = 48000, otherRates[] = {24000, 44100, 16000, 8000, 96000, 47999, 0, -48000, NAN, INFINITY};
enum { otherCount = sizeof(otherRates) / sizeof(otherRates[0]) };
static const AudioObjectPropertyScope scopes[] = {kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyScopeInput, kAudioObjectPropertyScopeOutput, 'ptru', 'none'};

extern _Atomic uint64_t later;

static AudioServerPlugInDriverRef part;
static AudioObjectID mic, inner, micStream, innerStream;
static UInt64 ticks;

#define must(what) \
  do { \
    if (!(what)) { \
      fprintf(stderr, "FAILED: %s (line %d): %s\n", __func__, __LINE__, #what); \
      exit(1); \
    } \
  } while (0)

static AudioObjectPropertyAddress at(AudioObjectPropertySelector selector, AudioObjectPropertyScope scope) {
  return (AudioObjectPropertyAddress){selector, scope, kAudioObjectPropertyElementMain};
}

static UInt32 get(AudioObjectID id, AudioObjectPropertySelector selector, AudioObjectPropertyScope scope, void *out, UInt32 size) {
  const AudioObjectPropertyAddress address = at(selector, scope);
  UInt32 used = 0;
  must((*part)->GetPropertyData(part, id, 0, &address, 0, NULL, size, &used, out) == noErr);
  return used;
}

static UInt32 number(AudioObjectID id, AudioObjectPropertySelector selector, AudioObjectPropertyScope scope) {
  UInt32 value = 0;
  must(get(id, selector, scope, &value, sizeof(value)) == sizeof(value));
  return value;
}

static Float64 rateOf(AudioObjectID id) {
  Float64 rate = 0;
  must(get(id, kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal, &rate, sizeof(rate)) == sizeof(rate));
  return rate;
}

static bool says(AudioObjectID id, AudioObjectPropertySelector selector, CFStringRef expected) {
  CFStringRef words = NULL;
  must(get(id, selector, kAudioObjectPropertyScopeGlobal, &words, sizeof(words)) == sizeof(words) && words);
  const bool isSame = CFEqual(words, expected);
  CFRelease(words);
  return isSame;
}

static SInt64 counted(CFStringRef name) {
  CFDictionaryRef count = NULL;
  SInt64 value = -1;
  must(get(inner, countOfSound, kAudioObjectPropertyScopeGlobal, &count, sizeof(count)) == sizeof(count) && count);
  must(CFPropertyListIsValid(count, kCFPropertyListBinaryFormat_v1_0));
  must(CFNumberGetValue(CFDictionaryGetValue(count, name), kCFNumberSInt64Type, &value));
  CFRelease(count);
  return value;
}

static _Atomic int running[8], wishes, allowed = 1000000;
static dispatch_queue_t changer;

static OSStatus start(AudioObjectID id) {
  const OSStatus status = (*part)->StartIO(part, id, 7);
  if (status == noErr) running[id]++;
  return status;
}

static OSStatus stop(AudioObjectID id) {
  const OSStatus status = (*part)->StopIO(part, id, 7);
  if (status == noErr) running[id]--;
  return status;
}

static OSStatus changed(AudioServerPlugInHostRef host, AudioObjectID id, UInt32 count, const AudioObjectPropertyAddress *addresses) {
  (void)host, (void)id, (void)count, (void)addresses;
  return noErr;
}
static OSStatus fromStorage(AudioServerPlugInHostRef host, CFStringRef key, CFPropertyListRef *out) {
  (void)host, (void)key, *out = NULL;
  return kAudioHardwareUnspecifiedError;
}
static OSStatus toStorage(AudioServerPlugInHostRef host, CFStringRef key, CFPropertyListRef data) {
  (void)host, (void)key, (void)data;
  return noErr;
}
static OSStatus offStorage(AudioServerPlugInHostRef host, CFStringRef key) {
  (void)host, (void)key;
  return noErr;
}
static OSStatus wantsChange(AudioServerPlugInHostRef host, AudioObjectID id, UInt64 action, void *info) {
  (void)host;
  dispatch_async(changer, ^{
    if (++wishes > allowed) {
      must((*part)->AbortDeviceConfigurationChange(part, id, action, info) == noErr);
      return;
    }
    const int had = running[id];
    for (int one = 0; one < had; one++) must((*part)->StopIO(part, id, 7) == noErr);
    must((*part)->PerformDeviceConfigurationChange(part, id, action, info) == noErr);
    for (int one = 0; one < had; one++) must((*part)->StartIO(part, id, 7) == noErr);
  });
  return noErr;
}
static const AudioServerPlugInHostInterface host = {changed, fromStorage, toStorage, offStorage, wantsChange};

static void settle(void) {
  for (int look = 0; look < 10; look++) {
    usleep(2000);
    dispatch_sync(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{});
    dispatch_sync(changer, ^{});
  }
}

static OSStatus askRate(AudioObjectID id, Float64 rate) {
  const AudioObjectPropertyAddress address = at(kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal);
  return (*part)->SetPropertyData(part, id, 0, &address, 0, NULL, sizeof(rate), &rate);
}

static OSStatus move(AudioObjectID id, Float64 time, UInt32 frames, Float32 *sound) {
  AudioServerPlugInIOCycleInfo cycle = {.mIOCycleCounter = 1, .mNominalIOBufferFrameSize = frames};
  if (id == mic) cycle.mInputTime.mSampleTime = time;
  else cycle.mOutputTime.mSampleTime = time;
  const UInt32 operation = id == mic ? kAudioServerPlugInIOOperationReadInput : kAudioServerPlugInIOOperationWriteMix;
  (*part)->BeginIOOperation(part, id, 7, operation, frames, &cycle);
  const OSStatus status = (*part)->DoIOOperation(part, id, id == mic ? micStream : innerStream, 7, operation, frames, &cycle, sound, NULL);
  (*part)->EndIOOperation(part, id, 7, operation, frames, &cycle);
  return status;
}

static Float32 voice(SInt64 frame, int channel) {
  UInt64 mixed = ((UInt64)frame * 2 + (UInt64)channel + 1) * 0x9E3779B97F4A7C15ULL;
  mixed ^= mixed >> 31;
  return (Float32)((Float64)(mixed >> 40) / (1 << 23) - 1) * 0.9f + 1e-6f;
}

static void fill(Float32 *sound, SInt64 from, UInt32 frames) {
  for (UInt32 frame = 0; frame < frames; frame++)
    for (int channel = 0; channel < 2; channel++) sound[frame * 2 + (UInt32)channel] = voice(from + frame, channel);
}

static bool isVoice(const Float32 *sound, SInt64 from, UInt32 frames) {
  Float32 expected[2];
  for (UInt32 frame = 0; frame < frames; frame++) {
    fill(expected, from + frame, 1);
    if (memcmp(expected, &sound[frame * 2], sizeof(expected))) return false;
  }
  return true;
}

static bool isSilence(const Float32 *sound, UInt32 frames) {
  for (UInt32 at = 0; at < frames * 2; at++)
    if (sound[at] != 0) return false;
  return true;
}

static void loads(const char *path) {
  CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, (CFIndex)strlen(path), true);
  CFPlugInRef plugIn = CFPlugInCreate(NULL, url);
  CFRelease(url);
  must(plugIn);
  CFArrayRef factories = CFPlugInFindFactoriesForPlugInTypeInPlugIn(kAudioServerPlugInTypeUUID, plugIn);
  must(factories && CFArrayGetCount(factories) == 1);
  CFUUIDRef factory = CFArrayGetValueAtIndex(factories, 0);
  must(!CFPlugInInstanceCreate(NULL, factory, IUnknownUUID));
  IUnknownVTbl **unknown = CFPlugInInstanceCreate(NULL, factory, kAudioServerPlugInTypeUUID);
  must(unknown);
  must((*unknown)->QueryInterface(unknown, CFUUIDGetUUIDBytes(kAudioServerPlugInDriverInterfaceUUID), (LPVOID *)&part) == S_OK && part);
  must((*part)->AddRef(part) == 3 && (*part)->Release(part) == 2 && (*unknown)->Release(unknown) == 1);
  void *nothing = &nothing;
  must((*part)->QueryInterface(part, CFUUIDGetUUIDBytes(kAudioServerPlugInTypeUUID), &nothing) == E_NOINTERFACE && !nothing);
  must((*part)->QueryInterface(part, CFUUIDGetUUIDBytes(IUnknownUUID), NULL) == E_POINTER);
  CFRelease(factories);
}

static void isPreparedFirst(void) {
  must((*part)->StartIO(part, 2, 1) == kAudioHardwareIllegalOperationError);
  must((*part)->Initialize(part, NULL) != noErr);
  must((*part)->Initialize(part, &host) == noErr);
}

static void showsOneMicrophoneAndHidesTheInnerEnd(void) {
  AudioObjectID devices[4];
  must(get(1, kAudioPlugInPropertyDeviceList, kAudioObjectPropertyScopeGlobal, devices, sizeof(devices)) == 2 * sizeof(AudioObjectID));
  const CFStringRef uids[] = {CFSTR("dev.bluebox.sound"), CFSTR("dev.bluebox.sound.far"), CFSTR("BlackHole2ch_UID")};
  AudioObjectID found[3];
  const AudioObjectPropertyAddress address = at(kAudioPlugInPropertyTranslateUIDToDevice, kAudioObjectPropertyScopeGlobal);
  UInt32 used;
  for (int one = 0; one < 3; one++)
    must((*part)->GetPropertyData(part, 1, 0, &address, sizeof(CFStringRef), &uids[one], sizeof(UInt32), &used, &found[one]) == noErr);
  must(found[0] == devices[0] && found[1] == devices[1] && found[2] == kAudioObjectUnknown);
  mic = devices[0], inner = devices[1];

  must(says(mic, kAudioObjectPropertyName, CFSTR("Bluebox Sound")) && says(mic, kAudioDevicePropertyDeviceUID, uids[0]));
  must(!says(inner, kAudioObjectPropertyName, CFSTR("Bluebox Sound")) && says(inner, kAudioDevicePropertyDeviceUID, uids[1]));
  must(!number(mic, kAudioDevicePropertyIsHidden, kAudioObjectPropertyScopeGlobal) && number(inner, kAudioDevicePropertyIsHidden, kAudioObjectPropertyScopeGlobal));
  for (int scope = 0; scope < 5; scope++) {
    const bool isInput = scopes[scope] == kAudioObjectPropertyScopeInput, isOutput = scopes[scope] == kAudioObjectPropertyScopeOutput;
    must(number(mic, kAudioDevicePropertyDeviceCanBeDefaultDevice, scopes[scope]) == isInput);
    must(!number(inner, kAudioDevicePropertyDeviceCanBeDefaultDevice, scopes[scope]));
    must(!number(mic, kAudioDevicePropertyDeviceCanBeDefaultSystemDevice, scopes[scope]) && !number(inner, kAudioDevicePropertyDeviceCanBeDefaultSystemDevice, scopes[scope]));
    AudioObjectID streams[4];
    const UInt32 heard = get(mic, kAudioDevicePropertyStreams, scopes[scope], streams, sizeof(streams)) / sizeof(AudioObjectID);
    if (heard) micStream = streams[0];
    const UInt32 spoken = get(inner, kAudioDevicePropertyStreams, scopes[scope], streams, sizeof(streams)) / sizeof(AudioObjectID);
    if (spoken) innerStream = streams[0];
    must(heard == (isInput || scope == 0) && spoken == (isOutput || scope == 0));
    Float64 rate = 0;
    must(get(mic, kAudioDevicePropertyNominalSampleRate, scopes[scope], &rate, sizeof(rate)) == sizeof(rate) && rate == 48000);
  }
  must(number(micStream, kAudioStreamPropertyDirection, anywhere) == 1 && number(innerStream, kAudioStreamPropertyDirection, anywhere) == 0);
  must(number(mic, kAudioDevicePropertyZeroTimeStampPeriod, anywhere) >= 10923);
  for (int end = 0; end < 2; end++) {
    AudioValueRange offered[8];
    must(get(end ? mic : inner, kAudioDevicePropertyAvailableNominalSampleRates, anywhere, offered, sizeof(offered)) == sizeof(AudioValueRange));
    must(offered[0].mMinimum == onlyRate && offered[0].mMaximum == onlyRate);
  }
  must(number(inner, kAudioDevicePropertySafetyOffset, kAudioObjectPropertyScopeOutput) == 480);
  AudioStreamBasicDescription format;
  must(get(micStream, kAudioStreamPropertyVirtualFormat, anywhere, &format, sizeof(format)) == sizeof(format));
  must(format.mSampleRate == 48000 && format.mChannelsPerFrame == 2 && format.mBitsPerChannel == 32 && format.mFormatFlags == 9);
}

static bool isWords(AudioObjectPropertySelector selector) {
  switch (selector) {
    case kAudioObjectPropertyName: case kAudioObjectPropertyManufacturer: case kAudioDevicePropertyDeviceUID: case kAudioDevicePropertyModelUID:
    case kAudioPlugInPropertyResourceBundle: case countOfSound: return true;
    default: return false;
  }
}

static int askOne(AudioObjectID id, AudioObjectPropertySelector selector, AudioObjectPropertyScope scope) {
  const AudioObjectPropertyAddress address = at(selector, scope);
  const bool has = (*part)->HasProperty(part, id, 0, &address);
  const bool isTranslation = selector == kAudioPlugInPropertyTranslateUIDToDevice || selector == kAudioPlugInPropertyTranslateUIDToBox;
  const CFStringRef asked = CFSTR("dev.bluebox.sound");
  const UInt32 with = isTranslation ? sizeof(asked) : 0;
  UInt32 size = 12345, used = 12345;
  Boolean settable = 2;
  UInt8 room[1024 + 64];
  memset(room, 0xA5, sizeof(room));
  const OSStatus sized = (*part)->GetPropertyDataSize(part, id, 0, &address, with, &asked, &size);
  must((sized == noErr) == has);
  must(((*part)->IsPropertySettable(part, id, 0, &address, &settable) == noErr) == has);
  if (!has) {
    must(sized == kAudioHardwareUnknownPropertyError || sized == kAudioHardwareBadObjectError);
    must((*part)->GetPropertyData(part, id, 0, &address, with, &asked, 1024, &used, room) == sized && room[0] == 0xA5);
    must((*part)->SetPropertyData(part, id, 0, &address, 0, NULL, 4, room) == sized);
    return 0;
  }
  must(settable <= 1 && size <= 1024);
  must((*part)->GetPropertyData(part, id, 0, &address, with, &asked, 1024, &used, room) == noErr && used == size);
  for (size_t at = size; at < sizeof(room); at++) must(room[at] == 0xA5);
  if (isWords(selector)) CFRelease(*(CFTypeRef *)(void *)room);
  if (!settable) must((*part)->SetPropertyData(part, id, 0, &address, 0, NULL, size, room) == kAudioHardwareUnsupportedOperationError);
  for (UInt32 small = 0; small < size; small++) {
    UInt8 *tight = malloc(small ? small : 1);
    used = 12345;
    const OSStatus status = (*part)->GetPropertyData(part, id, 0, &address, with, &asked, small, &used, tight);
    must(status == kAudioHardwareBadPropertySizeError || (status == noErr && used <= small && used > 0 && !isWords(selector)));
    free(tight);
  }
  return 1;
}

static void answersEveryQuestion(void) {
  int known = 0;
  for (AudioObjectID id = 0; id < 8; id++)
    for (int scope = 0; scope < 5; scope++)
      for (size_t one = 0; one < sizeof(selectors) / sizeof(selectors[0]); one++) known += askOne(id, selectors[one], scopes[scope]);
  srandom(1);
  for (int one = 0; one < 200000; one++) askOne((AudioObjectID)random() % 7, (UInt32)random(), (UInt32)random());
  const AudioObjectPropertySelector needed[] = {
      kAudioObjectPropertyBaseClass, kAudioObjectPropertyClass, kAudioObjectPropertyOwner, kAudioObjectPropertyName, kAudioObjectPropertyManufacturer,
      kAudioObjectPropertyOwnedObjects, kAudioDevicePropertyDeviceUID, kAudioDevicePropertyModelUID, kAudioDevicePropertyTransportType,
      kAudioDevicePropertyRelatedDevices, kAudioDevicePropertyClockDomain, kAudioDevicePropertyDeviceIsAlive, kAudioDevicePropertyDeviceIsRunning,
      kAudioDevicePropertyDeviceCanBeDefaultDevice, kAudioDevicePropertyDeviceCanBeDefaultSystemDevice, kAudioDevicePropertyLatency,
      kAudioDevicePropertyStreams, kAudioObjectPropertyControlList, kAudioDevicePropertySafetyOffset, kAudioDevicePropertyNominalSampleRate,
      kAudioDevicePropertyAvailableNominalSampleRates, kAudioDevicePropertyIsHidden, kAudioDevicePropertyPreferredChannelsForStereo,
      kAudioDevicePropertyPreferredChannelLayout, kAudioDevicePropertyZeroTimeStampPeriod, kAudioObjectPropertyCustomPropertyInfoList};
  for (int device = 0; device < 2; device++)
    for (int scope = 0; scope < 3; scope++)
      for (size_t one = 0; one < sizeof(needed) / sizeof(needed[0]); one++) must(askOne(device ? mic : inner, needed[one], scopes[scope]));
  printf("    %d answers to %zu selectors on 8 objects in 5 scopes\n", known, sizeof(selectors) / sizeof(selectors[0]));
}

static void refusesWrongCalls(void) {
  Float32 sound[2 * 64];
  AudioServerPlugInIOCycleInfo cycle = {0};
  Float64 time;
  UInt64 when, seed;
  Boolean will, inPlace;
  AudioObjectID made = 0;
  UInt32 used;
  const AudioObjectPropertyAddress rate = at(kAudioDevicePropertyNominalSampleRate, anywhere), translate = at(kAudioPlugInPropertyTranslateUIDToDevice, anywhere);
  const AudioServerPlugInClientInfo client = {7, getpid(), true, CFSTR("dev.bluebox.test")};
  AudioServerPlugInDriverInterface *strangerTable = NULL;
  const AudioServerPlugInDriverRef stranger = &strangerTable;

  must((*part)->CreateDevice(part, NULL, &client, &made) == kAudioHardwareUnsupportedOperationError && (*part)->DestroyDevice(part, mic) == kAudioHardwareUnsupportedOperationError);
  must((*part)->AddDeviceClient(part, mic, &client) == noErr && (*part)->RemoveDeviceClient(part, mic, &client) == noErr && (*part)->AddDeviceClient(part, micStream, &client) != noErr);
  for (AudioObjectID id = 0; id < 9; id++) {
    const bool isDevice = id == mic || id == inner;
    must((*part)->StopIO(part, id, 7) == (isDevice ? kAudioHardwareNotRunningError : kAudioHardwareBadObjectError));
    must((*part)->GetZeroTimeStamp(part, id, 7, &time, &when, &seed) == (isDevice ? kAudioHardwareNotRunningError : kAudioHardwareBadObjectError));
    if (isDevice) continue;
    must((*part)->StartIO(part, id, 7) == kAudioHardwareBadObjectError);
    must((*part)->DoIOOperation(part, id, micStream, 7, kAudioServerPlugInIOOperationReadInput, 64, &cycle, sound, NULL) == kAudioHardwareBadObjectError);
    must((*part)->WillDoIOOperation(part, id, 7, kAudioServerPlugInIOOperationReadInput, &will, &inPlace) == kAudioHardwareBadObjectError);
    must((*part)->PerformDeviceConfigurationChange(part, id, 0, NULL) == kAudioHardwareBadObjectError && (*part)->AbortDeviceConfigurationChange(part, id, 0, NULL) == kAudioHardwareBadObjectError);
  }
  const UInt32 operations[] = {'thrd', 'cycl', 'read', 'cinp', 'pinp', 'pout', 'mixo', 'pmix', 'cmix', 'rite', 0};
  for (int one = 0; one < 11; one++) {
    must((*part)->WillDoIOOperation(part, mic, 7, operations[one], &will, &inPlace) == noErr && will == (operations[one] == 'read') && inPlace);
    must((*part)->WillDoIOOperation(part, inner, 7, operations[one], &will, &inPlace) == noErr && will == (operations[one] == 'rite') && inPlace);
    if (operations[one] != 'read') must((*part)->DoIOOperation(part, mic, micStream, 7, operations[one], 64, &cycle, sound, NULL) != noErr);
    if (operations[one] != 'rite') must((*part)->DoIOOperation(part, inner, innerStream, 7, operations[one], 64, &cycle, sound, NULL) != noErr);
  }
  must((*part)->DoIOOperation(part, mic, innerStream, 7, 'read', 64, &cycle, sound, NULL) != noErr);
  must((*part)->DoIOOperation(part, mic, micStream, 7, 'read', 64, NULL, sound, NULL) != noErr);
  must((*part)->DoIOOperation(part, mic, micStream, 7, 'read', 64, &cycle, NULL, NULL) != noErr);
  must((*part)->GetPropertyData(part, mic, 0, NULL, 0, NULL, 8, &used, &time) != noErr && !(*part)->HasProperty(part, mic, 0, NULL));
  must((*part)->GetPropertyData(part, mic, 0, &rate, 0, NULL, 8, NULL, &time) != noErr && (*part)->GetPropertyData(part, mic, 0, &rate, 0, NULL, 8, &used, NULL) != noErr);
  must((*part)->GetPropertyDataSize(part, mic, 0, &rate, 0, NULL, NULL) != noErr && (*part)->IsPropertySettable(part, mic, 0, &rate, NULL) != noErr);
  must((*part)->SetPropertyData(part, mic, 0, &rate, 0, NULL, 8, NULL) != noErr && (*part)->SetPropertyData(part, mic, 0, &rate, 0, NULL, 4, &time) != noErr);
  must((*part)->GetPropertyData(part, 1, 0, &translate, 0, NULL, 4, &used, &made) != noErr);
  const CFStringRef none = NULL;
  must((*part)->GetPropertyData(part, 1, 0, &translate, sizeof(none), &none, 4, &used, &made) != noErr);
  must((*part)->StartIO(stranger, mic, 7) != noErr && !(*part)->HasProperty(stranger, mic, 0, &rate) && (*part)->Initialize(stranger, &host) != noErr);
  must((*part)->GetPropertyData(stranger, mic, 0, &rate, 0, NULL, 8, &used, &time) != noErr && (*part)->AddRef(&made) == 0);
}

static void carriesEverySampleUnchanged(void) {
  const UInt32 pieces[] = {128, 512, 441, 1024, 4096, 64, 1};
  static Float32 spoken[2 * most], heard[2 * most];
  SInt64 compared = 0;
  for (int one = 0; one < 4; one++) {
    must(start(one % 2 ? mic : inner) == noErr && start(one % 2 ? inner : mic) == noErr);
    for (int in = 0; in < 7; in++)
      for (int out = 0; out < 7; out++) {
        const SInt64 from = (in * 7 + out) * 40000LL;
        SInt64 written = from, read = from;
        while (read < from + 30000) {
          while (written < read + pieces[in]) {
            fill(spoken, written, pieces[out]);
            must(move(inner, (Float64)written, pieces[out], spoken) == noErr && isVoice(spoken, written, pieces[out]));
            written += pieces[out];
          }
          memset(heard, 0x7f, sizeof(heard));
          must(move(mic, (Float64)read, pieces[in], heard) == noErr && isVoice(heard, read, pieces[in]));
          read += pieces[in];
          compared += pieces[in];
        }
      }
    must(stop(mic) == noErr && stop(inner) == noErr);
  }
  printf("    %lld frames in 2 channels came out bit for bit\n", compared);
}

static void isSilentWhenNobodySpeaks(void) {
  static Float32 sound[2 * most];
  must(start(mic) == noErr);
  const SInt64 heardBefore = counted(CFSTR("heard"));
  memset(sound, 0x7f, sizeof(sound));
  must(move(mic, 0, 4096, sound) == noErr && isSilence(sound, 4096));
  must(start(inner) == noErr);
  fill(sound, 0, 4096);
  must(move(inner, 0, 4096, sound) == noErr);
  must(move(mic, 1000, 4096, sound) == noErr && isVoice(sound, 1000, 3096) && isSilence(&sound[2 * 3096], 1000));
  must(move(mic, 4096, 4096, sound) == noErr && isSilence(sound, 4096));
  for (int lap = 1; lap < 5; lap++) must(move(mic, lap * 65536.0, 4096, sound) == noErr && isSilence(sound, 4096));
  must(counted(CFSTR("heard")) - heardBefore == 3096);
  must(stop(inner) == noErr && move(mic, 0, 4096, sound) == noErr && isVoice(sound, 0, 4096));
  must(stop(mic) == noErr && start(mic) == noErr && move(mic, 0, 4096, sound) == noErr && isSilence(sound, 4096));
  must(start(inner) == noErr && move(mic, 0, 4096, sound) == noErr && isSilence(sound, 4096));
  must(number(mic, kAudioDevicePropertyDeviceIsRunning, anywhere) == 1 && counted(CFSTR("listeners")) == 1);

  const Float64 odd[] = {-1, -4096, -1e300, 1e300, NAN, INFINITY, -INFINITY, 0x1p43, 0x1p62, -2147483649.0};
  for (int one = 0; one < 10; one++) {
    fill(sound, 0, 64);
    must(move(inner, odd[one], 64, sound) == noErr);
    memset(sound, 0x7f, sizeof(sound));
    must(move(mic, odd[one], 64, sound) == noErr);
    for (int at = 0; at < 128; at++) must(isfinite(sound[at]) && fabsf(sound[at]) < 1);
  }
  for (int at = 0; at < 8; at++) sound[at] = (Float32[]){NAN, 0.5f, INFINITY, -INFINITY, 1.5f, -1.5f, -0.0f, 1e-30f}[at];
  must(move(inner, 9000, 4, sound) == noErr && move(mic, 9000, 4, sound) == noErr);
  const Float32 expected[] = {0, 0.5f, 0, 0, 1.5f, -1.5f, -0.0f, 1e-30f};
  must(!memcmp(sound, expected, sizeof(expected)));
  must(move(mic, 100, 0, sound) == noErr && move(inner, 100, 0, sound) == noErr);
  must(stop(mic) == noErr && stop(inner) == noErr);
}

static void bothEndsRunOnOneClock(void) {
  Float64 time[2], before = -1;
  UInt64 when[2], seed[2], anchor = 0, firstSeed = 0;
  mach_timebase_info_data_t base;
  mach_timebase_info(&base);
  ticks = 1000000000ULL * base.denom / base.numer;
  for (int one = 0; one < 4; one++) {
    must(start(inner) == noErr);
    later += ticks * 3;
    must(start(mic) == noErr);
    const UInt64 waits[] = {0, ticks / 7, ticks, 61 * ticks, 3600 * ticks, 86400 * ticks, 86400 * 400 * ticks};
    before = -1;
    for (int wait = 0; wait < 7; wait++) {
      later += waits[wait];
      do {
        must((*part)->GetZeroTimeStamp(part, mic, 7, &time[0], &when[0], &seed[0]) == noErr);
        must((*part)->GetZeroTimeStamp(part, inner, 7, &time[1], &when[1], &seed[1]) == noErr);
      } while (time[0] != time[1]);
      must(when[0] == when[1] && seed[0] == seed[1] && time[0] >= before && fmod(time[0], 16384) == 0);
      if (!wait) firstSeed = seed[0];
      must(seed[0] == firstSeed);
      const UInt64 now = mach_absolute_time();
      must(when[0] <= now && (Float64)(now - when[0]) / (Float64)ticks < 16384 / onlyRate + 2);
      const UInt64 began = when[0] - (UInt64)((__uint128_t)time[0] * ticks / (UInt64)onlyRate);
      if (!wait) anchor = began;
      must(began <= anchor + 1 && began + 1 >= anchor);
      before = time[0];
    }
    must(stop(mic) == noErr && start(mic) == noErr && (*part)->GetZeroTimeStamp(part, mic, 7, &time[0], &when[0], &seed[0]) == noErr && seed[0] == firstSeed);
    must(stop(mic) == noErr && stop(inner) == noErr && start(mic) == noErr);
    must((*part)->GetZeroTimeStamp(part, mic, 7, &time[0], &when[0], &seed[0]) == noErr && seed[0] != firstSeed && time[0] == 0);
    must(stop(mic) == noErr);
  }
}

static void takesOnlyItsOwnRateAndFormat(void) {
  AudioStreamBasicDescription good, bad;
  must(get(micStream, kAudioStreamPropertyVirtualFormat, anywhere, &good, sizeof(good)) == sizeof(good));
  const AudioObjectPropertyAddress address = at(kAudioStreamPropertyPhysicalFormat, anywhere);
  for (int end = 0; end < 2; end++) {
    const AudioObjectID id = end ? mic : inner, stream = end ? micStream : innerStream;
    must(askRate(id, onlyRate) == noErr);
    for (int one = 0; one < otherCount; one++) must(askRate(id, otherRates[one]) == kAudioHardwareIllegalOperationError);
    for (int one = 0; one < 7 + otherCount; one++) {
      bad = good;
      if (one == 0) bad.mFormatID = 'aac ';
      if (one == 1) bad.mFormatFlags = kAudioFormatFlagIsSignedInteger;
      if (one == 2) bad.mChannelsPerFrame = 1;
      if (one == 3) bad.mBitsPerChannel = 16;
      if (one == 4) bad.mBytesPerFrame = 4;
      if (one == 5) bad.mFramesPerPacket = 2;
      if (one == 6) bad.mBytesPerPacket = 4;
      if (one > 6) bad.mSampleRate = otherRates[one - 7];
      must((*part)->SetPropertyData(part, stream, 0, &address, 0, NULL, sizeof(bad), &bad) == kAudioDeviceUnsupportedFormatError);
    }
    bad = good;
    bad.mReserved = 7;
    must((*part)->SetPropertyData(part, stream, 0, &address, 0, NULL, sizeof(good), &good) == noErr);
    must((*part)->SetPropertyData(part, stream, 0, &address, 0, NULL, sizeof(bad), &bad) == noErr);
  }
  settle();
  must(wishes == 0);
}

static void bothEndsStayAtOneRateWhateverIsAsked(void) {
  static Float32 sound[2 * most];
  const AudioObjectPropertyAddress address = at(kAudioStreamPropertyVirtualFormat, anywhere);
  for (int allows = 0; allows < 6; allows++)
    for (int one = 0; one < 4; one++)
      for (int who = 0; who < 4; who++) {
        const bool before = who % 2;
        if (before) must(start(mic) == noErr && start(inner) == noErr);
        wishes = 0, allowed = allows;
        AudioStreamBasicDescription format;
        must(get(micStream, kAudioStreamPropertyVirtualFormat, anywhere, &format, sizeof(format)) == sizeof(format));
        format.mSampleRate = otherRates[one];
        if (who < 2) askRate(one % 2 ? mic : inner, otherRates[one]);
        else (*part)->SetPropertyData(part, one % 2 ? micStream : innerStream, 0, &address, 0, NULL, sizeof(format), &format);
        settle();
        if (!before) must(start(mic) == noErr && start(inner) == noErr);
        must(rateOf(mic) == rateOf(inner));
        fill(sound, 700, 512);
        must(move(inner, 700, 512, sound) == noErr && move(mic, 700, 512, sound) == noErr && isVoice(sound, 700, 512));
        must(stop(mic) == noErr && stop(inner) == noErr);
      }
  allowed = 1000000;
}

static long pagesTouched(AudioObjectID id, Float64 from) {
  static Float32 sound[2 * 512];
  struct rusage before, after;
  getrusage(RUSAGE_SELF, &before);
  for (UInt32 done = 0; done < ring; done += 512) must(move(id, from + done, 512, sound) == noErr);
  getrusage(RUSAGE_SELF, &after);
  return after.ru_minflt - before.ru_minflt;
}

static void touchesItsMemoryBeforeAnySound(void) {
  static Float32 sound[2 * 512];
  must(start(mic) == noErr && start(inner) == noErr);
  must(move(inner, 0, 512, sound) == noErr && move(mic, 0, 512, sound) == noErr);
  const long first = pagesTouched(inner, 0), second = pagesTouched(mic, 0);
  must(stop(mic) == noErr && stop(inner) == noErr);
#if !__has_feature(address_sanitizer) && !__has_feature(thread_sanitizer)
  must(first < 8 && second < 8);
#endif
  printf("    %ld new pages while speaking once through the ring, %ld while listening\n", first, second);
}

static _Atomic bool ends;
static _Atomic SInt64 upTo;
static _Atomic SInt64 right, late;

static Float64 placeNow(AudioObjectID id) {
  Float64 time;
  UInt64 when, seed;
  if ((*part)->GetZeroTimeStamp(part, id, 7, &time, &when, &seed) != noErr) return -1;
  return time + (Float64)(mach_absolute_time() - when) * rateOf(id) / (Float64)ticks;
}

static void *speaks(void *nothing) {
  Float32 sound[2 * 128];
  SInt64 next = (SInt64)placeNow(inner) / 128 * 128 + 1024;
  while (!ends) {
    if (next > (SInt64)placeNow(inner) + 1024) {
      usleep(500);
      continue;
    }
    fill(sound, next, 128);
    must(move(inner, (Float64)next, 128, sound) == noErr);
    next += 128;
    upTo = next;
  }
  return nothing;
}

static void *listens(void *nothing) {
  Float32 sound[2 * 480], one[2];
  const SInt64 begin = (SInt64)placeNow(mic) + 2048;
  SInt64 next = begin;
  while (!ends) {
    if (next + 480 > (SInt64)placeNow(mic)) {
      usleep(500);
      continue;
    }
    const SInt64 written = upTo;
    must(move(mic, (Float64)next, 480, sound) == noErr);
    const bool isStillThere = upTo - next < 60000;
    for (UInt32 frame = 0; frame < 480; frame++) {
      fill(one, next + frame, 1);
      const bool isRight = !memcmp(one, &sound[frame * 2], sizeof(one)), isSilent = isSilence(&sound[frame * 2], 1);
      must(isRight || isSilent);
      if (next + frame < written && isStillThere) must(isRight);
      if (isRight) right++;
      else late++;
    }
    next += 480;
  }
  return nothing;
}

static void speaksAndListensInRealTime(int seconds) {
  must(start(mic) == noErr && start(inner) == noErr);
  pthread_t threads[2];
  ends = false, upTo = 0;
  pthread_create(&threads[0], NULL, speaks, NULL);
  pthread_create(&threads[1], NULL, listens, NULL);
  sleep((unsigned)seconds);
  ends = true;
  for (int one = 0; one < 2; one++) pthread_join(threads[one], NULL);
  must(stop(mic) == noErr && stop(inner) == noErr && right > 0);
  printf("    %lld frames heard right, %lld came too late on this busy Mac and were silent, none was wrong\n", right, late);
}

static void *storms(void *which) {
  const long kind = (long)which;
  Float32 sound[2 * 256];
  unsigned seedling = (unsigned)kind + 1;
  while (!ends) {
    const SInt64 place = (SInt64)(rand_r(&seedling) % 200000);
    if (kind == 0) {
      fill(sound, place, 256);
      must(move(inner, (Float64)place, 256, sound) == noErr);
    }
    if (kind == 1) {
      must(move(mic, (Float64)place, 256, sound) == noErr);
      for (UInt32 frame = 0; frame < 256; frame++) must(isVoice(&sound[frame * 2], place + frame, 1) || isSilence(&sound[frame * 2], 1));
    }
    if (kind == 2) {
      const AudioObjectID id = rand_r(&seedling) % 2 ? mic : inner;
      if ((*part)->StartIO(part, id, 9) == noErr) (*part)->StopIO(part, id, 9);
    }
    if (kind == 3) askOne((AudioObjectID)(rand_r(&seedling) % 6), selectors[(size_t)rand_r(&seedling) % (sizeof(selectors) / sizeof(selectors[0]))], scopes[rand_r(&seedling) % 5]);
    if (kind == 4) {
      must(counted(CFSTR("spoken")) >= 0);
      placeNow(rand_r(&seedling) % 2 ? mic : inner);
    }
    if (kind == 5) {
      askRate(rand_r(&seedling) % 2 ? mic : inner, rand_r(&seedling) % 2 ? onlyRate : otherRates[rand_r(&seedling) % otherCount]);
      usleep(3000);
    }
  }
  return NULL;
}

static void survivesAStorm(int seconds) {
  pthread_t threads[6];
  ends = false;
  must(start(mic) == noErr);
  for (long kind = 0; kind < 6; kind++) pthread_create(&threads[kind], NULL, storms, (void *)kind);
  sleep((unsigned)seconds);
  ends = true;
  for (int one = 0; one < 6; one++) pthread_join(threads[one], NULL);
  must(rateOf(mic) == onlyRate && rateOf(inner) == onlyRate);
  must(stop(mic) == noErr && number(mic, kAudioDevicePropertyDeviceIsRunning, anywhere) == 0 && number(inner, kAudioDevicePropertyDeviceIsRunning, anywhere) == 0);
}

#define run(test) \
  do { \
    test; \
    printf("ok  %s\n", #test); \
    fflush(stdout); \
  } while (0)

int main(int count, char **words) {
  if (count != 3) return 2;
  const int seconds = atoi(words[2]);
  changer = dispatch_queue_create("host", DISPATCH_QUEUE_SERIAL);
  run(loads(words[1]));
  run(isPreparedFirst());
  run(showsOneMicrophoneAndHidesTheInnerEnd());
  run(answersEveryQuestion());
  run(refusesWrongCalls());
  run(touchesItsMemoryBeforeAnySound());
  run(carriesEverySampleUnchanged());
  run(isSilentWhenNobodySpeaks());
  run(bothEndsRunOnOneClock());
  run(takesOnlyItsOwnRateAndFormat());
  run(bothEndsStayAtOneRateWhateverIsAsked());
  run(speaksAndListensInRealTime(seconds));
  run(survivesAStorm(seconds));
  must((*part)->Release(part) == 0 && (*part)->Release(part) == 0);
  return 0;
}
