import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { NEmpty, NStatCard, NSuccess } from '../ui';
import type { IconName } from '../icons';

// The placeholder tests deliberately pass names outside the IconName union —
// the runtime defence exists for untyped/legacy callers, so the test casts.
const asIconName = (s: string) => s as unknown as IconName;

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../context', () => {
  const theme = new Proxy({}, { get: () => 'transparent' });
  return {
    useTheme: () => ({ theme, isDark: false }),
    useLang: () => ({ lang: 'en', isRTL: false, t: (k: string) => k, setLang: jest.fn() }),
    useToast: () => ({ show: jest.fn() }),
  };
});

describe('NEmpty icon', () => {
  it.each(['document', 'calendar', 'alert', 'shield'])('draws the icon "%s" instead of printing its name', async (name) => {
    await render(<NEmpty icon={asIconName(name)} title="Nothing here" />);
    expect(screen.getByText('Nothing here')).toBeTruthy();
    expect(screen.queryByText(name)).toBeNull();
  });

  it('never prints an unknown string as text (placeholder icon instead)', async () => {
    await render(<NEmpty icon={asIconName("⚠️")} title="Nothing here" />);
    expect(screen.getByText('Nothing here')).toBeTruthy();
    expect(screen.queryByText('⚠️')).toBeNull();
  });
});

describe('NEmpty icon aliases', () => {
  it.each(['flask', 'notifications', 'hospital', 'checklist'])('"%s" resolves to a real icon', async (name) => {
    await render(<NEmpty icon={asIconName(name)} title="Nothing here" />);
    expect(screen.queryByText(name)).toBeNull();
  });
});

describe('NStatCard and NSuccess icons', () => {
  it.each(['trendingUp', 'clock', 'users', 'check'])('NStatCard draws "%s" instead of printing it', async (name) => {
    await render(<NStatCard icon={asIconName(name)} label="Revenue" value="10" />);
    expect(screen.getByText('Revenue')).toBeTruthy();
    expect(screen.queryByText(name)).toBeNull();
  });
  it('NStatCard never prints a glyph as text (placeholder icon instead)', async () => {
    await render(<NStatCard icon="chart" label="Revenue" value="10" />);
    expect(screen.getByText('Revenue')).toBeTruthy();
    expect(screen.queryByText('chart')).toBeNull();
  });
  it('NSuccess draws a named icon', async () => {
    await render(<NSuccess icon="check" title="Done" />);
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.queryByText('check')).toBeNull();
  });
});
