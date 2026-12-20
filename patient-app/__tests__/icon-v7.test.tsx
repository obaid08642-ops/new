import * as TestRenderer from 'react-test-renderer';
import type { ReactTestRendererJSON } from 'react-test-renderer';

import { Button, IconButton } from '../../packages/ui-native/src/components/Button';
import { FIcon } from '../../packages/ui-native/src/components/FIcon';
import { V7Icon } from '../../packages/ui-native/src/components/V7Icon';
import {
  V7_ART,
  V7_ART_NAMES,
  V7_BY_FILL_ICON,
  V7_BY_LEGACY_NAME,
  V7_GRADIENTS,
} from '../../packages/ui/icons/v7-art';
import { FILL_ICON_PATHS } from '../../packages/ui/icons/fill';

// Legacy Icon reads theme/language from the app context; the artwork branch
// does not use it, and the font branch is covered by icon-glyphs.test.ts.
jest.mock('../src/context/AppContext', () => ({
  useApp: () => ({ isDark: false, lang: 'ar' }),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Icon: LegacyIcon } = require('../src/components/Icon');

/**
 * ICON slice 2 — owner-approved v7 FRAMELESS artwork + buttons (2026-12-10
 * ~15:15 +03, supersedes v5) in patient-app.
 * Artwork-only at tile scale, filled glyph in chip below it, legacy service
 * names on the same drawings. The map is the contract: a service must not
 * wear one shape on a tile and another in a row/empty state.
 */

function render(el: React.ReactElement): ReactTestRendererJSON[] {
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(el);
  });
  const json = tree.toJSON();
  if (json === null) return [];
  return Array.isArray(json) ? json : [json];
}

describe('v7 artwork data', () => {
  it('carries the approved twelve plus the ten reused slice-1 drawings', () => {
    expect([...V7_ART_NAMES].sort()).toEqual(
      [
        'bandage',
        'blood-drop',
        'bone',
        'brain',
        'doctor',
        'lab-tube',
        'nursing-home',
        'pharmacy-capsule',
        'prescription',
        'radiology',
        'stethoscope',
        'syringe',
        'ambulance',
        'baby',
        'tooth',
        'eye',
        'heart',
        'facility',
        'shield',
        'delivery',
        'pregnancy',
        'emergency',
      ].sort(),
    );
  });

  it('every gradient paint resolves and no halo/shadow paint exists', () => {
    const paints = new Set<string>();
    const walk = (prims: readonly unknown[]) => {
      for (const prim of prims as Record<string, unknown>[]) {
        if (prim.el === 'g') walk(prim.children as unknown[]);
        for (const key of ['fill', 'stroke']) {
          if (typeof prim[key] === 'string') paints.add(prim[key] as string);
        }
      }
    };
    for (const name of V7_ART_NAMES) walk(V7_ART[name]);
    for (const paint of paints) {
      if (paint.startsWith('@')) expect(V7_GRADIENTS[paint.slice(1)]).toBeTruthy();
      expect(paint.toLowerCase()).not.toContain('halo');
      expect(paint.toLowerCase()).not.toContain('shadow');
    }
  });

  it('maps only real filled glyphs to real drawings', () => {
    for (const [fill, art] of Object.entries(V7_BY_FILL_ICON)) {
      expect(FILL_ICON_PATHS).toHaveProperty(fill);
      expect(V7_ART).toHaveProperty(art as string);
    }
    for (const art of Object.values(V7_BY_LEGACY_NAME)) {
      expect(V7_ART).toHaveProperty(art as string);
    }
  });
});

describe('FIcon v7 path', () => {
  it('renders artwork-only (96 grid, no chip) at tile scale', () => {
    const [root] = render(<FIcon icon="pill" tone="coral" size={52} />);
    const json = JSON.stringify(root);
    expect(json).toContain('v7-icon-pharmacy-capsule');
    expect(json).not.toContain('nabd-ficon');
  });

  it('keeps the filled glyph in its chip below tile scale', () => {
    const [root] = render(<FIcon icon="pill" tone="coral" size={20} />);
    expect(JSON.stringify(root)).not.toContain('v7-icon-');
  });

  it('keeps unmapped services on the filled glyph at any size', () => {
    const [root] = render(<FIcon icon="bowl-food" tone="peach" size={52} />);
    expect(JSON.stringify(root)).not.toContain('v7-icon-');
    const [amb] = render(<FIcon icon="ambulance" tone="peach" size={52} />);
    expect(JSON.stringify(amb)).toContain('v7-icon-ambulance');
  });
});

describe('legacy Icon v7 path', () => {
  it('draws the new doctor at tile scale', () => {
    const [root] = render(<LegacyIcon name="doctor" size={48} />);
    expect(JSON.stringify(root)).toContain('v7-icon-doctor');
  });

  it('keeps small service glyphs and non-service glyphs on the font', () => {
    const [small] = render(<LegacyIcon name="doctor" size={18} />);
    expect(JSON.stringify(small)).not.toContain('v7-icon-');
    const [ui] = render(<LegacyIcon name="search" size={48} />);
    expect(JSON.stringify(ui)).not.toContain('v7-icon-');
  });
});

describe('V7Icon', () => {
  it('renders every approved drawing on the 96 grid', () => {
    for (const name of V7_ART_NAMES) {
      const [svg] = render(<V7Icon name={name} size={44} />);
      expect(svg).toBeTruthy();
      expect(svg!.props.vbWidth).toBe(96);
    }
  });
});

describe('v7 frameless buttons', () => {
  it('no variant carries a frame border', () => {
    for (const variant of ['primary', 'outline', 'secondary', 'danger', 'lime', 'ghost'] as const) {
      const [root] = render(<Button label="احجز" variant={variant} />);
      expect(JSON.stringify(root)).not.toMatch(/"borderWidth":(?!0[,}])/);
    }
    for (const variant of ['plain', 'outlined', 'filled', 'tinted', 'glass'] as const) {
      const [root] = render(<IconButton name="bell" label="تنبيهات" variant={variant} />);
      expect(JSON.stringify(root)).not.toMatch(/"borderWidth":(?!0[,}])/);
    }
  });

  it('primary is a layered diagonal gradient with no cast shadow', () => {
    const [root] = render(<Button label="احجز" variant="primary" size="lg" />);
    const json = JSON.stringify(root);
    expect(json).not.toContain('boxShadow');
    expect(json).toContain('nabd-btn-');
  });
});
