export interface Stand {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly a: number;
  readonly drawn?: boolean;
}

export interface House {
  readonly sound: boolean;
  readonly resting: boolean;
  readonly lifted: boolean;
  readonly natural: () => void;
  readonly stand: (where: () => Stand | null) => void;
  readonly ring: (on: boolean) => void;
  readonly lamp: (level: number) => void;
}
