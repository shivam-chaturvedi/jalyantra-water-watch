import { describe, expect, it } from 'vitest';
import {
  calculateDistrictStats,
  calculateKPIStats,
  describeWaterLevelChange,
  District,
  generateAlerts,
  SensorReading,
  transformFirebaseReadings,
  wellDepthChange30Days,
} from './data';

describe('transformFirebaseReadings', () => {
  it('keeps one reading when a device sends the same reading twice', () => {
    const reading = (depth: number, collectedDateTime: string) => ({
      deviceId: '11',
      depth,
      collectedDate: collectedDateTime.slice(0, 10),
      collectedDateTime,
      lat: 18.64,
      long: 72.87,
    });
    const [sensor] = transformFirebaseReadings({
      '11': {
        '-P5_aaaaaaaaaaaaaaaa': reading(9.1, '2026-11-04T14:30:00'),
        '-P5_bbbbbbbbbbbbbbbb': reading(9.1, '2026-11-04T14:30:00'),
        '-P5_cccccccccccccccc': reading(9.2, '2026-11-04T14:34:00'),
      },
    });
    expect(sensor.history.map((p) => p.id)).toEqual(['-P5_aaaaaaaaaaaaaaaa', '-P5_cccccccccccccccc']);
    expect(sensor.depth).toBe(9.2);
  });
});

// change30Days is a DEPTH change: positive = water deeper = water level fell.
const district = (name: string, change30Days: number): District => ({
  name,
  avgDepth: 5,
  sensorCount: 1,
  criticalPercentage: 0,
  change30Days,
  change30DaysWellCount: 1,
  riskLevel: 'safe',
  lat: 0,
  long: 0,
  history: [],
});

describe('describeWaterLevelChange', () => {
  it('treats a smaller depth as the water level rising', () => {
    expect(describeWaterLevelChange(-0.1)).toEqual({ waterLevelChange: 0.1, trend: 'rising' });
  });

  it('treats a larger depth as the water level falling', () => {
    expect(describeWaterLevelChange(1.5)).toEqual({ waterLevelChange: -1.5, trend: 'falling' });
  });

  it('calls a change that rounds to 0.0 m stable, without a -0', () => {
    const result = describeWaterLevelChange(0.04);
    expect(result.trend).toBe('stable');
    expect(Object.is(result.waterLevelChange, -0)).toBe(false);
  });
});

describe('rapid decline alerts', () => {
  it('fires when the water level fell, not when it rose', () => {
    const alerts = generateAlerts([district('Falling', 1.5), district('Rising', -3)]);
    expect(alerts.map((a) => a.district)).toEqual(['Falling']);
    expect(alerts[0].severity).toBe('warning');
  });

  it('is critical when the water level fell more than 2 m', () => {
    expect(generateAlerts([district('Falling', 2.5)])[0].severity).toBe('critical');
  });
});

describe('fastest decline KPI', () => {
  it('picks the district whose water level fell the most', () => {
    const stats = calculateKPIStats([], [district('A', 0.5), district('B', 1.2), district('C', -2)]);
    expect(stats.fastestDecliningDistrict).toBe('B');
    expect(stats.fastestDeclineRate).toBe(1.2);
  });

  it('reports no decline when every district improved', () => {
    const stats = calculateKPIStats([], [district('A', -0.5), district('B', -1)]);
    expect(stats.fastestDeclineRate).toBe(0);
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 11, 12);
/** Readings once a day: depths[i] is (depths.length - 1 - i) days before NOW. */
const dailyHistory = (depths: number[], endMs = NOW) =>
  depths.map((depth, i) => {
    const timestamp = endMs - (depths.length - 1 - i) * DAY_MS;
    return { id: String(i), depth, timestamp, collectedDate: new Date(timestamp).toISOString().slice(0, 10) };
  });
const well = (deviceId: string, districtName: string, history: ReturnType<typeof dailyHistory>) =>
  ({
    deviceId,
    district: districtName,
    village: 'V',
    depth: history.at(-1)?.depth ?? 0,
    lastSync: new Date(history.at(-1)?.timestamp ?? NOW).toISOString(),
    history,
  }) as unknown as SensorReading;

describe('wellDepthChange30Days', () => {
  it('is the last day median minus the first day median', () => {
    expect(wellDepthChange30Days(dailyHistory([8.5, 8.6, 8.4, 8.5, 8.5, 8.6, 8.4, 8.2]), NOW - 30 * DAY_MS)).toBeCloseTo(-0.3);
  });

  it('ignores a pump spike inside a day', () => {
    const history = dailyHistory([5, 5, 5, 5, 5, 5, 5, 5]);
    history.push({ ...history.at(-1)!, id: 'spike1', depth: 30 }, { ...history.at(-1)!, id: 'spike2', depth: 5 });
    expect(wellDepthChange30Days(history, NOW - 30 * DAY_MS)).toBe(0);
  });

  it('needs readings at least 7 days apart', () => {
    expect(wellDepthChange30Days(dailyHistory([5, 6, 7]), NOW - 30 * DAY_MS)).toBeNull();
    expect(wellDepthChange30Days(dailyHistory([5]), NOW - 30 * DAY_MS)).toBeNull();
  });
});

describe('calculateDistrictStats 30-day change', () => {
  it('does not compare a quiet well old reading with recent readings of another well', () => {
    // The Buldhana case: well 11 flat at ~8.5 m; wells 12 and 14 sent one reading each, months ago.
    const [district] = calculateDistrictStats([
      well('11', 'Buldhana', dailyHistory([8.49, 8.5, 8.5, 8.48, 8.5, 8.49, 8.5, 8.48])),
      well('12', 'Buldhana', dailyHistory([7.71], NOW - 140 * DAY_MS)),
      well('14', 'Buldhana', dailyHistory([2.88], NOW - 130 * DAY_MS)),
    ]);
    expect(district.change30Days).toBe(0);
    expect(district.change30DaysWellCount).toBe(1);
    expect(generateAlerts([district])).toEqual([]);
  });

  it('averages the change of each well that has enough readings', () => {
    const [district] = calculateDistrictStats([
      well('a', 'D', dailyHistory([2.0, 2.0, 2.0, 2.0, 2.0, 2.0, 2.0, 3.0])), // fell 1 m
      well('b', 'D', dailyHistory([4.0, 4.0, 4.0, 4.0, 4.0, 4.0, 4.0, 4.6])), // fell 0.6 m
    ]);
    expect(district.change30Days).toBe(0.8);
    expect(describeWaterLevelChange(district.change30Days)).toEqual({ waterLevelChange: -0.8, trend: 'falling' });
  });

  it('reports no trend when no well has enough readings', () => {
    const [district] = calculateDistrictStats([well('x', 'D', dailyHistory([3.0], NOW - 90 * DAY_MS))]);
    expect(district.change30DaysWellCount).toBe(0);
    expect(district.change30Days).toBe(0);
  });
});
