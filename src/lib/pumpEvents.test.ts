import { describe, expect, it } from 'vitest';
import {
  buildPumpRunSegments,
  pumpWindowChartRows,
  segmentIntoPumpEvents,
  summarize24h,
  type PumpRunSegment,
} from '@/lib/pumpEvents';
import type { SensorHistoryPoint } from '@/lib/data';

function point(id: string, minute: number, depth: number, online = 'session-a'): SensorHistoryPoint {
  return {
    id,
    depth,
    collectedDate: '2026-07-18',
    timestamp: Date.UTC(2026, 6, 18, 10, minute),
    deviceOnlineSince: online,
  };
}

function runs(points: SensorHistoryPoint[]): PumpRunSegment[] {
  return buildPumpRunSegments(segmentIntoPumpEvents(points));
}

describe('pump run detection', () => {
  it('counts only sessions with verified drawdown', () => {
    const segments = runs([
      point('drawdown-1', 0, 7.4),
      point('drawdown-2', 8, 7.46),
      point('recovery-1', 40, 7.55, 'session-b'),
      point('recovery-2', 50, 7.42, 'session-b'),
      point('flat-1', 80, 7.5, 'session-c'),
      point('flat-2', 90, 7.51, 'session-c'),
    ]);

    expect(segments).toHaveLength(1);
    expect(segments[0].drawdown).toBeCloseTo(0.06);
  });

  it('summarizes pump runs from the same validated segments', () => {
    const summary = summarize24h([
      point('drawdown-1', 0, 7.4),
      point('drawdown-2', 8, 7.46),
      point('recovery-1', 40, 7.55, 'session-b'),
      point('recovery-2', 50, 7.42, 'session-b'),
    ]);

    expect(summary.pumpRuns).toBe(1);
    expect(summary.maxDrawdown).toBeCloseTo(0.06);
  });
});

describe('pumpWindowChartRows', () => {
  it('plots readings even when no pump run qualifies (device 06, 3 Dec)', () => {
    const flat = [point('a', 0, 0.49), point('b', 1, 0.49), point('c', 2, 0.5), point('d', 3, 0.5)];
    const rows = pumpWindowChartRows(flat, runs(flat));
    expect(rows.filter((r) => r.depth != null)).toHaveLength(4);
    expect(rows.some((r) => r.isRunStart || r.isRunEnd)).toBe(false);
  });

  it('breaks the line between power-on sessions', () => {
    const pts = [point('a', 0, 1), point('b', 1, 1), point('c', 40, 1.1), point('d', 41, 1.1)];
    const rows = pumpWindowChartRows(pts, []);
    expect(rows).toHaveLength(5);
    expect(rows[2]!.depth).toBeNull();
  });
});
