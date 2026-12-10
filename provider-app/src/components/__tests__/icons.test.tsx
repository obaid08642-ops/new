import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { I, IBg, ProviderIcon, hasIcon, hasArtwork } from '../icons';
import { ARTWORK } from '../icons-artwork';
import { tokens } from '../../theme/tokens';

jest.mock('../../context', () => {
  const { tokens: t } = require('../../theme/tokens');
  return {
    useTheme: () => ({
      theme: { text: t.text, textInv: t.background, primary: t.primary },
      isDark: false,
    }),
  };
});

const viewBoxes = () => {
  const found: number[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return; if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.type === 'RNSVGSvgView') found.push(node.props.vbWidth);
    (node.children ?? []).forEach(walk);
  };
  walk(screen.toJSON());
  return found;
};

describe('provider icon system (v5 artwork slice)', () => {
  it.each(['doctor', 'pill', 'prescription', 'stethoscope', 'scan', 'facility'])(
    '%s renders 96-grid artwork, artwork only', async (name) => {
      await render(<I name={name} size={28} />);
      expect(viewBoxes()).toEqual([96]);
    });
  it('artwork set has 30 medical/service names', () => {
    expect(Object.keys(ARTWORK)).toHaveLength(30);
  });

  it('line family stays on the 24 grid', async () => {
    await render(<I name="home" size={22} />);
    expect(viewBoxes()).toEqual([24]);
  });

  it('artwork falls back to the line glyph at tiny sizes', async () => {
    await render(<I name="heart" size={12} />);
    expect(viewBoxes()).toEqual([24]);
  });
  it('artwork falls back on explicit-white surfaces', async () => {
    await render(<I name="heart" size={48} color={tokens.primaryFg} />);
    expect(viewBoxes()).toEqual([24]);
  });
  it('artwork falls back on textInv surfaces', async () => {
    await render(<I name="eye" size={20} color={tokens.background} />);
    expect(viewBoxes()).toEqual([24]);
  });

  it('IBg shows artwork alone, no tinted box behind it', async () => {
    await render(<IBg name="lab" size={18} />);
    expect(viewBoxes()).toEqual([96]);
  });
  it('ProviderIcon shows artwork alone, no tinted box behind it', async () => {
    await render(<ProviderIcon type="nursing" size={24} />);
    expect(viewBoxes()).toEqual([96]);
  });

  it('aliases and unknown names keep the old contract', async () => {
    expect(hasIcon('drugs')).toBe(true);
    expect(hasArtwork('drugs')).toBe(true);
    expect(hasIcon('no-such-icon')).toBe(false);
    await render(<I name="no-such-icon" size={22} />);
    expect(viewBoxes()).toEqual([]);
  });
});
