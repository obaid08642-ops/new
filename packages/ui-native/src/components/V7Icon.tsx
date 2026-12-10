import * as React from 'react';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import {
  V7_ART,
  V7_GRADIENTS,
  V7_GRID,
  type V7ArtName,
  type V7Prim,
} from '../../../ui/icons/v7-art';

/**
 * <V7Icon> — the owner-approved v7 FRAMELESS service artwork (2026-12-10, supersedes v5), native
 * renderer. Geometry and frozen palette live in packages/ui/icons/v7-art.ts
 * (one source, same rule as the illustrated set); this file only draws it.
 *
 * Style law: FRAMELESS artwork only — no ink frame, transparent background,
 * no halo, no shadow, no circle/chip behind the drawing. The caller supplies the card; this supplies
 * the drawing at exactly `size` points square.
 *
 * Gradient ids are namespaced per icon name so two different drawings on one
 * screen never share a def; the same drawing twice reuses identical defs.
 */

export interface V7IconProps {
  name: V7ArtName;
  size?: number;
  /** Accessible name. Omit when the icon sits beside visible text. */
  label?: string;
  testID?: string;
}

function paint(value: string | undefined, prefix: string): string | undefined {
  if (!value) return undefined;
  return value.startsWith('@') ? `url(#${prefix}-${value.slice(1)})` : value;
}

function PrimNode({ prim, prefix }: { prim: V7Prim; prefix: string }) {
  const transform = 'transform' in prim ? prim.transform : undefined;
  const common = {
    fill: 'fill' in prim ? paint(prim.fill, prefix) : undefined,
    stroke: 'stroke' in prim ? paint(prim.stroke, prefix) : undefined,
    strokeWidth: 'strokeWidth' in prim ? prim.strokeWidth : undefined,
    strokeOpacity: 'strokeOpacity' in prim ? prim.strokeOpacity : undefined,
    opacity: 'opacity' in prim ? prim.opacity : undefined,
    transform,
  };
  switch (prim.el) {
    case 'g':
      return (
        <G transform={transform}>
          {prim.children.map((child, i) => (
            <React.Fragment key={i}><PrimNode prim={child} prefix={prefix} /></React.Fragment>
          ))}
        </G>
      );
    case 'path':
      return <Path d={prim.d} strokeLinecap="round" strokeLinejoin="round" {...common} />;
    case 'circle':
      return <Circle cx={prim.cx} cy={prim.cy} r={prim.r} {...common} />;
    case 'ellipse':
      return <Ellipse cx={prim.cx} cy={prim.cy} rx={prim.rx} ry={prim.ry} {...common} />;
    case 'rect':
      return <Rect x={prim.x} y={prim.y} width={prim.w} height={prim.h} rx={prim.rx} {...common} />;
    case 'text':
      // The Rx on the prescription. Serif italic bold as approved; Georgia is
      // iOS, Android falls back to its serif — the letters, not the foundry,
      // are the approved part.
      return (
        <SvgText
          x={prim.x}
          y={prim.y}
          fontFamily="Georgia, 'Times New Roman', serif"
          fontSize={27}
          fontStyle="italic"
          fontWeight="bold"
          fill={paint(prim.fill, prefix)}
          textAnchor="middle"
        >
          {prim.text}
        </SvgText>
      );
  }
}

export function V7Icon({ name, size = 48, label, testID }: V7IconProps) {
  const prims = V7_ART[name];
  const prefix = `nabd-v7-${name}`;
  const used = new Set<string>();
  const collect = (list: readonly V7Prim[]) => {
    for (const prim of list) {
      if (prim.el === 'g') collect(prim.children);
      for (const value of ['fill' in prim ? prim.fill : undefined, 'stroke' in prim ? prim.stroke : undefined]) {
        if (value?.startsWith('@')) used.add(value.slice(1));
      }
    }
  };
  collect(prims);

  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${V7_GRID} ${V7_GRID}`}
      testID={testID ?? `v7-icon-${name}`}
      accessible={Boolean(label)}
      accessibilityRole={label ? 'image' : 'none'}
      accessibilityLabel={label}
    >
      <Defs>
        {[...used].map((id) => {
          const gradient = V7_GRADIENTS[id];
          const stops = gradient.stops.map(([offset, color]) => (
            <Stop key={offset} offset={offset} stopColor={color} />
          ));
          return gradient.kind === 'linear' ? (
            <LinearGradient key={id} id={`${prefix}-${id}`} x1="0" y1="0" x2="0.65" y2="1">
              {stops}
            </LinearGradient>
          ) : (
            <RadialGradient key={id} id={`${prefix}-${id}`} cx="0.30" cy="0.24" r="1.05">
              {stops}
            </RadialGradient>
          );
        })}
      </Defs>
      {prims.map((prim, i) => (
        <React.Fragment key={i}><PrimNode prim={prim as V7Prim} prefix={prefix} /></React.Fragment>
      ))}
    </Svg>
  );
}

export type { V7ArtName };
