// bun test: builder behaviours the case scripts rely on but do not all exercise today.
import { describe, expect, test } from 'bun:test'
import { buildImage, type Op } from './image'
import { BS, Disk } from './reader'

const T = '2025-01-01T00:00:00Z'
const bytes = (blocks: number, fill: number) => new Uint8Array(blocks * BS).fill(fill)

describe('buildImage', () => {
  test('a reuse write does not drag the next ordinary write back onto freed blocks', () => {
    const ops: Op[] = [
      { op: 'write', path: '/a', t: T, data: bytes(4, 1) },
      { op: 'write', path: '/b', t: T, data: bytes(1, 2) },
      { op: 'delete', path: '/a', t: T },
      { op: 'write', path: '/c', t: T, data: bytes(1, 3), reuse: true }, // first-fit: onto a's first block
      { op: 'write', path: '/d', t: T, data: bytes(1, 4) }, // next-fit: after b, leaving a's other blocks intact
    ]
    const disk = new Disk(buildImage('T', ops).bytes)
    const blocksOf = (name: string) => disk.inodes().find((n) => n.name === name)!.blocks
    const a = blocksOf('a'), b = blocksOf('b')
    expect(blocksOf('c')).toEqual([a[0]!])
    expect(blocksOf('d')[0]).toBeGreaterThan(b[b.length - 1]!)
    expect(disk.overwritten(disk.inodes().find((n) => n.name === 'a')!.ino)).toHaveLength(1)
  })

  test('access and stomp on a missing path throw instead of writing inode 0', () => {
    expect(() => buildImage('T', [{ op: 'access', path: '/nope', t: T }])).toThrow('cannot access missing /nope')
    expect(() => buildImage('T', [{ op: 'stomp', path: '/nope', t: T, set: { b: T } }])).toThrow('cannot stomp missing /nope')
  })
})
