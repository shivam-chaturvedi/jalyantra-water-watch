import { describe, expect, it } from 'vitest';
import { calculateKPIStats, describeWaterLevelChange, District, generateAlerts, transformFirebaseReadings } from './data';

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
