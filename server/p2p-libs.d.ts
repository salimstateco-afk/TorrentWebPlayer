declare module 'bittorrent-protocol' {
  import type { Duplex } from 'node:stream';

  export interface WireExtension {
    name?: string;
  }

  export default class Wire extends Duplex {
    constructor(type?: string, peEnabled?: number);
    peerChoking: boolean;
    peerInterested: boolean;
    amChoking: boolean;
    amInterested: boolean;
    peerPieces: { get(index: number): boolean };
    ut_metadata?: {
      on(event: 'metadata', listener: (metadata: Uint8Array) => void): void;
      on(event: 'warning', listener: (err: Error) => void): void;
      fetch(): void;
    };
    ut_pex?: {
      on(event: 'peer', listener: (peer: string) => void): void;
      start(): void;
    };
    use(ext: unknown): void;
    handshake(
      infoHash: string | Uint8Array,
      peerId: string | Uint8Array,
      extensions?: Record<string, boolean>,
    ): void;
    setKeepAlive(enable: boolean): void;
    interested(): void;
    uninterested(): void;
    choke(): void;
    unchoke(): void;
    have(pieceIndex: number): void;
    bitfield(bitfield: Uint8Array): void;
    request(
      pieceIndex: number,
      offset: number,
      length: number,
      cb: (err: Error | null, block: Uint8Array) => void,
    ): void;
    destroy(): this;
    on(event: string, listener: (...args: any[]) => void): this;
  }
}

declare module 'bittorrent-dht' {
  import type { EventEmitter } from 'node:events';

  export class Client extends EventEmitter {
    constructor(opts?: Record<string, unknown>);
    listen(port?: number, cb?: () => void): void;
    lookup(infoHash: string | Uint8Array, cb?: (err: Error | null, nodes: number) => void): void;
    announce(infoHash: string | Uint8Array, port: number, cb?: () => void): void;
    address(): { port: number; address: string };
    destroy(cb?: () => void): void;
  }
  export default Client;
}

declare module 'ut_metadata' {
  export default function utMetadata(metadata?: Uint8Array): unknown;
}

declare module 'ut_pex' {
  export default function utPex(): unknown;
}

declare module 'bencode' {
  const bencode: {
    decode(data: Uint8Array | Buffer | string): any;
    encode(data: unknown): Uint8Array;
  };
  export default bencode;
}
