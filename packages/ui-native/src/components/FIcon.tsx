import * as React from 'react';
import { View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import type { FIconProps } from '../../../ui/components/contract';
import { FILL_ICON_PATHS, FILL_ICON_VIEWBOX } from '../../../ui/icons/fill';
import { V7_BY_FILL_ICON } from '../../../ui/icons/v7-art';
import { tokens } from '../../../design-tokens/dist/ts/tokens';
import { V7Icon } from './V7Icon';

/**
 * <FIcon> — React Native. Same geometry (packages/ui/icons/fill.ts, ported from
 * canvas/FIcon.dc.html) and the same rules as the web renderer: radius 32% of the
 * edge, glyph 52%, `soft` / `solid` / `none` chips, colours from
 * color.service.<tone> for the given theme. Decorative unless `label` is given.
 *
 * v7 artwork (owner-approved 2026-12-10, ICON slice 2): a service/medical
 * glyph that has an approved v7 drawing (V7_BY_FILL_ICON) renders that drawing
 * artwork-only — no chip, no halo, no shadow — at tile scale (size >= 36,
 * which covers service tiles, list rows and empty states). Below tile scale
 * the filled glyph in its chip stays: at 18-26pt the layered artwork's detail
 * is lost and the chip is the list language the screens are built on. The box
 * is `size` square either way, so no layout moves. `tone`/`chip` are ignored
 * on the artwork path (frozen palette); they still typecheck for callers.
 * The web renderer adopts the same map in its slice, so a service is the same
 * drawing on both — until then this is a disclosed app-first divergence.
 */
export const V7_TILE_MIN_SIZE = 36;

export function FIcon({ icon, tone, size = 52, chip = 'soft', label, testID, theme = 'light' }: FIconProps & { theme?: 'light' | 'dark' }) {
  const artwork = size >= V7_TILE_MIN_SIZE ? V7_BY_FILL_ICON[icon] : undefined;
  if (artwork) {
    return (
      <View
        testID={testID}
        accessible={Boolean(label)}
        accessibilityRole={label ? 'image' : undefined}
        accessibilityLabel={label}
        importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}
        style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      >
        <V7Icon name={artwork} size={size} />
      </View>
    );
  }
  const t = tokens(theme);
  const c = t.color.service[tone];
  const glyph = chip === 'none' ? size : Math.round(size * 0.52);
  const radius = Math.round(size * 0.32);
  const gradientId = `nabd-ficon-${tone}`;

  return (
    <View
      testID={testID}
      accessible={Boolean(label)}
      accessibilityRole={label ? 'image' : undefined}
      accessibilityLabel={label}
      importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: chip === 'soft' ? c.bg : 'transparent',
        boxShadow: chip === 'solid' ? t.shadow.tile : undefined,
        overflow: chip === 'solid' ? 'hidden' : 'visible',
      }}
    >
      {chip === 'solid' ? (
        <Svg width={size} height={size} style={{ position: 'absolute', top: 0, start: 0 }}>
          <Defs>
            {/* 160deg, as on the board */}
            <LinearGradient id={gradientId} x1="0.33" y1="0" x2="0.67" y2="1">
              <Stop offset="0" stopColor={c.solid.from} />
              <Stop offset="1" stopColor={c.solid.to} />
            </LinearGradient>
          </Defs>
          <Rect width={size} height={size} rx={radius} fill={`url(#${gradientId})`} />
        </Svg>
      ) : null}
      {/* above the gradient: a positioned sibling paints over static content on web */}
      <View style={{ zIndex: 1 }}>
        <Svg width={glyph} height={glyph} viewBox={FILL_ICON_VIEWBOX}>
          <Path d={FILL_ICON_PATHS[icon]} fill={chip === 'solid' ? t.color.icon.onSolid : c.fg} />
        </Svg>
      </View>
    </View>
  );
}
