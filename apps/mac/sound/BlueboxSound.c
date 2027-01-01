// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Bluebox Contributors. The words of the license are in LICENSE at the root of this repository.
// spec/mac/sound.md, "Story: Speak into a call without another maker's program"

#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CoreFoundation.h>
#include <mach/mach_time.h>
#include <math.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <string.h>

enum { thePlugIn = kAudioObjectPlugInObject, microphone, microphoneStream, farEnd, farEndStream };
enum { channels = 2, frameBytes = channels * sizeof(Float32), ringFrames = 1 << 16, clockPeriod = 1 << 14, frameBits = 44 };
enum { framesPerSecond = 48000, mayBeLate = framesPerSecond / 100, soundCount = 'bbct' };

typedef struct {
  const AudioObjectID id, stream;
  const CFStringRef name, uid;
  const AudioObjectPropertyScope side;
  _Atomic UInt64 anchor, line;
  _Atomic UInt32 listeners;
} Device;

static Device devices[] = {
    {microphone, microphoneStream, CFSTR("Bluebox Sound"), CFSTR("dev.bluebox.sound"), kAudioObjectPropertyScopeInput, 0, 0, 0},
    {farEnd, farEndStream, CFSTR("Bluebox Sound, inner end"), CFSTR("dev.bluebox.sound.far"), kAudioObjectPropertyScopeOutput, 0, 0, 0},
};

static _Atomic UInt32 references = 0;
static _Atomic UInt64 ticksPerSecond = 0;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static UInt64 lines = 0;

static _Atomic UInt64 ringMarks[ringFrames], ringSound[ringFrames];
static _Atomic UInt64 spokenFrames, heardFrames;

static Device *deviceOf(AudioObjectID id) {
  for (int at = 0; at < 2; at++)
    if (devices[at].id == id || devices[at].stream == id) return &devices[at];
  return NULL;
}

static Device *otherEnd(const Device *device) { return device == &devices[0] ? &devices[1] : &devices[0]; }

static void startLine(Device *device) {
  const Device *other = otherEnd(device);
  const bool joins = other->listeners > 0;
  device->anchor = joins ? other->anchor : mach_absolute_time();
  device->line = joins ? other->line : ++lines;
}

static bool markOf(const Device *device, Float64 start, UInt32 at, UInt64 *place, UInt64 *mark) {
  if (!(start > -(Float64)ringFrames && start < (Float64)(1LL << (frameBits - 1)))) return false;
  const SInt64 frame = (SInt64)floor(start + 0.5) + at;
  if (frame < 0) return false;
  *place = (UInt64)frame & (ringFrames - 1);
  *mark = atomic_load_explicit(&device->line, memory_order_relaxed) << frameBits | ((UInt64)frame + 1);
  return true;
}

static void speak(const Device *device, Float64 start, UInt32 frames, const Float32 *sound) {
  UInt64 place, mark;
  for (UInt32 at = 0; at < frames; at++) {
    if (!markOf(device, start, at, &place, &mark)) continue;
    Float32 frame[channels];
    for (UInt32 channel = 0; channel < channels; channel++) {
      const Float32 value = sound[at * channels + channel];
      frame[channel] = isfinite(value) ? value : 0;
    }
    UInt64 packed;
    memcpy(&packed, frame, frameBytes);
    atomic_store_explicit(&ringMarks[place], 0, memory_order_relaxed);
    atomic_store_explicit(&ringSound[place], packed, memory_order_release);
    atomic_store_explicit(&ringMarks[place], mark, memory_order_release);
  }
  atomic_fetch_add_explicit(&spokenFrames, frames, memory_order_relaxed);
}

static void hear(const Device *device, Float64 start, UInt32 frames, Float32 *sound) {
  UInt64 place, mark, heard = 0;
  memset(sound, 0, (size_t)frames * frameBytes);
  for (UInt32 at = 0; at < frames; at++) {
    if (!markOf(device, start, at, &place, &mark)) continue;
    if (atomic_load_explicit(&ringMarks[place], memory_order_acquire) != mark) continue;
    const UInt64 packed = atomic_load_explicit(&ringSound[place], memory_order_acquire);
    if (atomic_load_explicit(&ringMarks[place], memory_order_relaxed) != mark) continue;
    memcpy(&sound[at * channels], &packed, frameBytes);
    heard++;
  }
  atomic_fetch_add_explicit(&heardFrames, heard, memory_order_relaxed);
}

typedef struct {
  UInt32 size, item;
  union {
    UInt32 number, numbers[2];
    Float64 rate;
    CFTypeRef object;
    AudioObjectID ids[4];
    AudioValueRange range;
    AudioStreamBasicDescription format;
    AudioStreamRangedDescription ranged;
    AudioServerPlugInCustomPropertyInfo custom;
    struct {
      AudioChannelLayoutTag tag;
      AudioChannelBitmap bitmap;
      UInt32 count;
      AudioChannelDescription channels[channels];
    } layout;
  } data;
} Answer;

static bool number(Answer *answer, UInt32 value) {
  answer->size = answer->item = sizeof(UInt32);
  answer->data.number = value;
  return true;
}

static bool words(Answer *answer, CFStringRef value) {
  answer->size = answer->item = sizeof(CFTypeRef);
  answer->data.object = value;
  return true;
}

static bool ids(Answer *answer, UInt32 count, AudioObjectID first, AudioObjectID second) {
  answer->item = sizeof(AudioObjectID);
  answer->size = count * answer->item;
  answer->data.ids[0] = first;
  answer->data.ids[1] = second;
  return true;
}

static bool whole(Answer *answer, UInt32 size) {
  answer->size = answer->item = size;
  return true;
}

static AudioStreamBasicDescription ourFormat(void) {
  return (AudioStreamBasicDescription){
      .mSampleRate = framesPerSecond,
      .mFormatID = kAudioFormatLinearPCM,
      .mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagsNativeEndian | kAudioFormatFlagIsPacked,
      .mBytesPerPacket = frameBytes,
      .mFramesPerPacket = 1,
      .mBytesPerFrame = frameBytes,
      .mChannelsPerFrame = channels,
      .mBitsPerChannel = 8 * sizeof(Float32),
  };
}

static bool answerPlugIn(AudioObjectPropertySelector selector, CFStringRef asked, Answer *answer) {
  switch (selector) {
    case kAudioObjectPropertyBaseClass: return number(answer, kAudioObjectClassID);
    case kAudioObjectPropertyClass: return number(answer, kAudioPlugInClassID);
    case kAudioObjectPropertyOwner: return number(answer, kAudioObjectUnknown);
    case kAudioObjectPropertyManufacturer: return words(answer, CFSTR("Bluebox"));
    case kAudioObjectPropertyOwnedObjects:
    case kAudioPlugInPropertyDeviceList: return ids(answer, 2, microphone, farEnd);
    case kAudioPlugInPropertyBoxList: return ids(answer, 0, 0, 0);
    case kAudioPlugInPropertyTranslateUIDToBox: return number(answer, kAudioObjectUnknown);
    case kAudioPlugInPropertyTranslateUIDToDevice:
      for (int at = 0; at < 2; at++)
        if (asked && CFEqual(asked, devices[at].uid)) return number(answer, devices[at].id);
      return number(answer, kAudioObjectUnknown);
    case kAudioPlugInPropertyResourceBundle: return words(answer, CFSTR(""));
    default: return false;
  }
}

static bool answerDevice(const Device *device, const AudioObjectPropertyAddress *address, Answer *answer) {
  const bool isHere = address->mScope == kAudioObjectPropertyScopeGlobal || address->mScope == device->side;
  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass: return number(answer, kAudioObjectClassID);
    case kAudioObjectPropertyClass: return number(answer, kAudioDeviceClassID);
    case kAudioObjectPropertyOwner: return number(answer, thePlugIn);
    case kAudioObjectPropertyName: return words(answer, device->name);
    case kAudioObjectPropertyManufacturer: return words(answer, CFSTR("Bluebox"));
    case kAudioDevicePropertyDeviceUID: return words(answer, device->uid);
    case kAudioDevicePropertyModelUID: return words(answer, CFSTR("dev.bluebox.sound.model"));
    case kAudioObjectPropertyOwnedObjects:
    case kAudioDevicePropertyStreams: return ids(answer, isHere ? 1 : 0, device->stream, 0);
    case kAudioObjectPropertyControlList: return ids(answer, 0, 0, 0);
    case kAudioDevicePropertyRelatedDevices: return ids(answer, 1, device->id, 0);
    case kAudioDevicePropertyTransportType: return number(answer, kAudioDeviceTransportTypeVirtual);
    case kAudioDevicePropertyClockDomain: return number(answer, 0);
    case kAudioDevicePropertyDeviceIsAlive: return number(answer, 1);
    case kAudioDevicePropertyDeviceIsRunning: return number(answer, device->listeners > 0);
    case kAudioDevicePropertyIsHidden: return number(answer, device->id == farEnd);
    case kAudioDevicePropertyDeviceCanBeDefaultDevice:
      return number(answer, device->id == microphone && address->mScope == kAudioObjectPropertyScopeInput);
    case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice: return number(answer, 0);
    case kAudioDevicePropertyLatency: return number(answer, 0);
    case kAudioDevicePropertySafetyOffset: return number(answer, device->id == farEnd ? mayBeLate : 0);
    case kAudioDevicePropertyZeroTimeStampPeriod: return number(answer, clockPeriod);
    case kAudioDevicePropertyWantsControlsRestored:
    case kAudioDevicePropertyWantsStreamFormatsRestored: return number(answer, 0);
    case kAudioDevicePropertyNominalSampleRate:
      answer->data.rate = framesPerSecond;
      return whole(answer, sizeof(Float64));
    case kAudioDevicePropertyAvailableNominalSampleRates:
      answer->data.range = (AudioValueRange){framesPerSecond, framesPerSecond};
      return whole(answer, sizeof(AudioValueRange));
    case kAudioDevicePropertyPreferredChannelsForStereo:
      answer->data.numbers[0] = 1;
      answer->data.numbers[1] = 2;
      return whole(answer, 2 * sizeof(UInt32));
    case kAudioDevicePropertyPreferredChannelLayout:
      answer->data.layout.tag = kAudioChannelLayoutTag_UseChannelDescriptions;
      answer->data.layout.count = channels;
      answer->data.layout.channels[0].mChannelLabel = kAudioChannelLabel_Left;
      answer->data.layout.channels[1].mChannelLabel = kAudioChannelLabel_Right;
      return whole(answer, sizeof(answer->data.layout));
    case kAudioObjectPropertyCustomPropertyInfoList:
      answer->data.custom = (AudioServerPlugInCustomPropertyInfo){
          soundCount, kAudioServerPlugInCustomPropertyDataTypeCFPropertyList, kAudioServerPlugInCustomPropertyDataTypeNone};
      answer->item = sizeof(AudioServerPlugInCustomPropertyInfo);
      answer->size = device->id == farEnd ? answer->item : 0;
      return true;
    case soundCount: return device->id == farEnd && words(answer, NULL);
    default: return false;
  }
}

static bool answerStream(const Device *device, AudioObjectPropertySelector selector, Answer *answer) {
  switch (selector) {
    case kAudioObjectPropertyBaseClass: return number(answer, kAudioObjectClassID);
    case kAudioObjectPropertyClass: return number(answer, kAudioStreamClassID);
    case kAudioObjectPropertyOwner: return number(answer, device->id);
    case kAudioObjectPropertyName: return words(answer, device->name);
    case kAudioObjectPropertyOwnedObjects: return ids(answer, 0, 0, 0);
    case kAudioStreamPropertyIsActive: return number(answer, 1);
    case kAudioStreamPropertyDirection: return number(answer, device->id == microphone);
    case kAudioStreamPropertyTerminalType:
      return number(answer, device->id == microphone ? kAudioStreamTerminalTypeMicrophone : kAudioStreamTerminalTypeLine);
    case kAudioStreamPropertyStartingChannel: return number(answer, 1);
    case kAudioStreamPropertyLatency: return number(answer, 0);
    case kAudioStreamPropertyVirtualFormat:
    case kAudioStreamPropertyPhysicalFormat:
      answer->data.format = ourFormat();
      return whole(answer, sizeof(AudioStreamBasicDescription));
    case kAudioStreamPropertyAvailableVirtualFormats:
    case kAudioStreamPropertyAvailablePhysicalFormats:
      answer->data.ranged = (AudioStreamRangedDescription){ourFormat(), {framesPerSecond, framesPerSecond}};
      return whole(answer, sizeof(AudioStreamRangedDescription));
    default: return false;
  }
}

static OSStatus answerFor(AudioObjectID id, const AudioObjectPropertyAddress *address, CFStringRef asked, Answer *answer) {
  const Device *device = deviceOf(id);
  memset(answer, 0, sizeof(*answer));
  if (!address) return kAudioHardwareIllegalOperationError;
  if (id != thePlugIn && !device) return kAudioHardwareBadObjectError;
  const bool isKnown = id == thePlugIn  ? answerPlugIn(address->mSelector, asked, answer)
                       : id == device->id ? answerDevice(device, address, answer)
                                          : answerStream(device, address->mSelector, answer);
  return isKnown ? noErr : kAudioHardwareUnknownPropertyError;
}

static bool canBeSet(AudioObjectID id, AudioObjectPropertySelector selector) {
  const Device *device = deviceOf(id);
  if (!device) return false;
  if (id == device->id) return selector == kAudioDevicePropertyNominalSampleRate;
  return selector == kAudioStreamPropertyVirtualFormat || selector == kAudioStreamPropertyPhysicalFormat;
}

static CFDictionaryRef countSound(void) {
  const SInt64 spoken = (SInt64)spokenFrames, heard = (SInt64)heardFrames, listeners = devices[0].listeners;
  const void *names[] = {CFSTR("spoken"), CFSTR("heard"), CFSTR("listeners")};
  const void *values[] = {
      CFNumberCreate(NULL, kCFNumberSInt64Type, &spoken),
      CFNumberCreate(NULL, kCFNumberSInt64Type, &heard),
      CFNumberCreate(NULL, kCFNumberSInt64Type, &listeners),
  };
  CFDictionaryRef count = CFDictionaryCreate(NULL, names, values, 3, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  for (int at = 0; at < 3; at++) CFRelease(values[at]);
  return count;
}

static void touchTheRing(void) {
  for (int at = 0; at < ringFrames; at++) {
    atomic_store_explicit(&ringMarks[at], 0, memory_order_relaxed);
    atomic_store_explicit(&ringSound[at], 0, memory_order_relaxed);
  }
}

static AudioServerPlugInDriverInterface driver;
static AudioServerPlugInDriverInterface *driverPointer = &driver;

static bool isUs(const void *who) { return who == &driverPointer; }

static HRESULT queryInterface(void *who, REFIID wanted, LPVOID *out) {
  if (!out) return E_POINTER;
  *out = NULL;
  if (!isUs(who)) return E_NOINTERFACE;
  CFUUIDRef id = CFUUIDCreateFromUUIDBytes(NULL, wanted);
  const bool isKnown = id && (CFEqual(id, IUnknownUUID) || CFEqual(id, kAudioServerPlugInDriverInterfaceUUID));
  if (id) CFRelease(id);
  if (!isKnown) return E_NOINTERFACE;
  references++;
  *out = &driverPointer;
  return S_OK;
}

static ULONG addReference(void *who) { return isUs(who) ? ++references : 0; }

static ULONG release(void *who) {
  UInt32 now = references;
  while (isUs(who) && now > 0)
    if (atomic_compare_exchange_weak(&references, &now, now - 1)) return now - 1;
  return 0;
}

static OSStatus initialize(AudioServerPlugInDriverRef who, AudioServerPlugInHostRef host) {
  if (!isUs(who)) return kAudioHardwareBadObjectError;
  if (!host) return kAudioHardwareIllegalOperationError;
  mach_timebase_info_data_t base;
  mach_timebase_info(&base);
  touchTheRing();
  ticksPerSecond = 1000000000ULL * base.denom / base.numer;
  return noErr;
}

static OSStatus createDevice(AudioServerPlugInDriverRef who, CFDictionaryRef words, const AudioServerPlugInClientInfo *client, AudioObjectID *out) {
  (void)who, (void)words, (void)client, (void)out;
  return kAudioHardwareUnsupportedOperationError;
}

static OSStatus destroyDevice(AudioServerPlugInDriverRef who, AudioObjectID id) {
  (void)who, (void)id;
  return kAudioHardwareUnsupportedOperationError;
}

static Device *deviceFor(const void *who, AudioObjectID id) {
  Device *device = isUs(who) ? deviceOf(id) : NULL;
  return device && device->id == id ? device : NULL;
}

static OSStatus changeClient(AudioServerPlugInDriverRef who, AudioObjectID id, const AudioServerPlugInClientInfo *client) {
  (void)client;
  return deviceFor(who, id) ? noErr : kAudioHardwareBadObjectError;
}

static OSStatus besideChange(AudioServerPlugInDriverRef who, AudioObjectID id, UInt64 action, void *info) {
  (void)action, (void)info;
  return deviceFor(who, id) ? noErr : kAudioHardwareBadObjectError;
}

static Boolean hasProperty(AudioServerPlugInDriverRef who, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *address) {
  (void)pid;
  Answer answer;
  return isUs(who) && answerFor(id, address, NULL, &answer) == noErr;
}

static OSStatus isPropertySettable(AudioServerPlugInDriverRef who, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *address, Boolean *out) {
  (void)pid;
  Answer answer;
  if (!isUs(who)) return kAudioHardwareBadObjectError;
  if (!out) return kAudioHardwareIllegalOperationError;
  const OSStatus status = answerFor(id, address, NULL, &answer);
  if (status == noErr) *out = canBeSet(id, address->mSelector);
  return status;
}

static OSStatus getPropertyDataSize(AudioServerPlugInDriverRef who, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *address,
                                    UInt32 qualifierSize, const void *qualifier, UInt32 *out) {
  (void)pid, (void)qualifierSize, (void)qualifier;
  Answer answer;
  if (!isUs(who)) return kAudioHardwareBadObjectError;
  if (!out) return kAudioHardwareIllegalOperationError;
  const OSStatus status = answerFor(id, address, NULL, &answer);
  if (status == noErr) *out = answer.size;
  return status;
}

static OSStatus getPropertyData(AudioServerPlugInDriverRef who, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *address,
                                UInt32 qualifierSize, const void *qualifier, UInt32 size, UInt32 *outSize, void *out) {
  (void)pid;
  Answer answer;
  if (!isUs(who)) return kAudioHardwareBadObjectError;
  if (!address || !outSize || !out) return kAudioHardwareIllegalOperationError;
  CFStringRef asked = NULL;
  if (id == thePlugIn && (address->mSelector == kAudioPlugInPropertyTranslateUIDToDevice || address->mSelector == kAudioPlugInPropertyTranslateUIDToBox)) {
    if (qualifierSize != sizeof(CFStringRef) || !qualifier) return kAudioHardwareBadPropertySizeError;
    memcpy(&asked, qualifier, sizeof(asked));
    if (!asked) return kAudioHardwareIllegalOperationError;
  }
  const OSStatus status = answerFor(id, address, asked, &answer);
  if (status != noErr) return status;
  if (answer.size > 0 && size < answer.item) return kAudioHardwareBadPropertySizeError;
  if (id == farEnd && address->mSelector == soundCount) answer.data.object = countSound();
  const UInt32 fits = answer.size < size ? answer.size : size - size % answer.item;
  memcpy(out, &answer.data, fits);
  *outSize = fits;
  return noErr;
}

static OSStatus setPropertyData(AudioServerPlugInDriverRef who, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *address,
                                UInt32 qualifierSize, const void *qualifier, UInt32 size, const void *data) {
  (void)pid, (void)qualifierSize, (void)qualifier;
  Answer answer;
  if (!isUs(who)) return kAudioHardwareBadObjectError;
  const OSStatus status = answerFor(id, address, NULL, &answer);
  if (status != noErr) return status;
  if (!canBeSet(id, address->mSelector)) return kAudioHardwareUnsupportedOperationError;
  if (size != answer.size) return kAudioHardwareBadPropertySizeError;
  if (!data) return kAudioHardwareIllegalOperationError;
  if (address->mSelector == kAudioDevicePropertyNominalSampleRate) return memcmp(data, &answer.data, size) ? kAudioHardwareIllegalOperationError : noErr;
  return memcmp(data, &answer.data, offsetof(AudioStreamBasicDescription, mReserved)) ? kAudioDeviceUnsupportedFormatError : noErr;
}

static OSStatus startIO(AudioServerPlugInDriverRef who, AudioObjectID id, UInt32 client) {
  (void)client;
  Device *device = deviceFor(who, id);
  if (!device) return kAudioHardwareBadObjectError;
  pthread_mutex_lock(&lock);
  const bool mayStart = ticksPerSecond > 0 && device->listeners < UINT32_MAX;
  if (mayStart) {
    if (device->listeners == 0) startLine(device);
    device->listeners++;
  }
  pthread_mutex_unlock(&lock);
  return mayStart ? noErr : kAudioHardwareIllegalOperationError;
}

static OSStatus stopIO(AudioServerPlugInDriverRef who, AudioObjectID id, UInt32 client) {
  (void)client;
  Device *device = deviceFor(who, id);
  if (!device) return kAudioHardwareBadObjectError;
  pthread_mutex_lock(&lock);
  const bool isRunning = device->listeners > 0;
  if (isRunning) device->listeners--;
  pthread_mutex_unlock(&lock);
  return isRunning ? noErr : kAudioHardwareNotRunningError;
}

static OSStatus getZeroTimeStamp(AudioServerPlugInDriverRef who, AudioObjectID id, UInt32 client, Float64 *sampleTime, UInt64 *hostTime, UInt64 *seed) {
  (void)client;
  const Device *device = deviceFor(who, id);
  if (!device) return kAudioHardwareBadObjectError;
  if (!sampleTime || !hostTime || !seed) return kAudioHardwareIllegalOperationError;
  if (device->listeners == 0) return kAudioHardwareNotRunningError;
  const UInt64 now = mach_absolute_time(), anchor = device->anchor, ticks = ticksPerSecond;
  const __uint128_t passed = now > anchor ? now - anchor : 0;
  const UInt64 frames = (UInt64)(passed * framesPerSecond / ((__uint128_t)ticks * clockPeriod)) * clockPeriod;
  *sampleTime = (Float64)frames;
  *hostTime = anchor + (UInt64)((__uint128_t)frames * ticks / framesPerSecond);
  *seed = device->line;
  return noErr;
}

static bool doesOperation(const Device *device, UInt32 operation) {
  return operation == (UInt32)(device->id == microphone ? kAudioServerPlugInIOOperationReadInput : kAudioServerPlugInIOOperationWriteMix);
}

static OSStatus willDoIOOperation(AudioServerPlugInDriverRef who, AudioObjectID id, UInt32 client, UInt32 operation, Boolean *will, Boolean *inPlace) {
  (void)client;
  const Device *device = deviceFor(who, id);
  if (!device) return kAudioHardwareBadObjectError;
  if (will) *will = doesOperation(device, operation);
  if (inPlace) *inPlace = true;
  return noErr;
}

static OSStatus besideIOOperation(AudioServerPlugInDriverRef who, AudioObjectID id, UInt32 client, UInt32 operation, UInt32 frames,
                                  const AudioServerPlugInIOCycleInfo *cycle) {
  (void)client, (void)operation, (void)frames, (void)cycle;
  return deviceFor(who, id) ? noErr : kAudioHardwareBadObjectError;
}

static OSStatus doIOOperation(AudioServerPlugInDriverRef who, AudioObjectID id, AudioObjectID stream, UInt32 client, UInt32 operation, UInt32 frames,
                              const AudioServerPlugInIOCycleInfo *cycle, void *main, void *second) {
  (void)client, (void)second;
  const Device *device = deviceFor(who, id);
  if (!device || stream != device->stream) return kAudioHardwareBadObjectError;
  if (!doesOperation(device, operation)) return kAudioHardwareUnsupportedOperationError;
  if (!cycle || !main) return kAudioHardwareIllegalOperationError;
  if (id == microphone) hear(device, cycle->mInputTime.mSampleTime, frames, main);
  else speak(device, cycle->mOutputTime.mSampleTime, frames, main);
  return noErr;
}

static AudioServerPlugInDriverInterface driver = {
    ._reserved = NULL,
    .QueryInterface = queryInterface,
    .AddRef = addReference,
    .Release = release,
    .Initialize = initialize,
    .CreateDevice = createDevice,
    .DestroyDevice = destroyDevice,
    .AddDeviceClient = changeClient,
    .RemoveDeviceClient = changeClient,
    .PerformDeviceConfigurationChange = besideChange,
    .AbortDeviceConfigurationChange = besideChange,
    .HasProperty = hasProperty,
    .IsPropertySettable = isPropertySettable,
    .GetPropertyDataSize = getPropertyDataSize,
    .GetPropertyData = getPropertyData,
    .SetPropertyData = setPropertyData,
    .StartIO = startIO,
    .StopIO = stopIO,
    .GetZeroTimeStamp = getZeroTimeStamp,
    .WillDoIOOperation = willDoIOOperation,
    .BeginIOOperation = besideIOOperation,
    .DoIOOperation = doIOOperation,
    .EndIOOperation = besideIOOperation,
};

__attribute__((visibility("default"))) void *BlueboxSound_Create(CFAllocatorRef allocator, CFUUIDRef type) {
  (void)allocator;
  if (!type || !CFEqual(type, kAudioServerPlugInTypeUUID)) return NULL;
  references++;
  return &driverPointer;
}
