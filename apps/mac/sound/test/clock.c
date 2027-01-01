// SPDX-License-Identifier: MIT
#include <mach/mach_time.h>
#include <stdatomic.h>

_Atomic uint64_t later = 0;

static uint64_t shiftedTime(void) { return mach_absolute_time() + later; }

__attribute__((used, section("__DATA,__interpose"))) static const struct {
  const void *ours, *theirs;
} swaps[] = {{(const void *)shiftedTime, (const void *)mach_absolute_time}};
