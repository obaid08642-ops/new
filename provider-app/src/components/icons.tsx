/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 * ║ NABDAH PLUS — PREMIUM VECTOR ICON SYSTEM ║
 * ║ SVG-based icons using react-native-svg ║
 * ║ Clean medical UI — NO emoji anywhere ║
 * ╚══════════════════════════════════════════════════════════════════════════╝
 *
 * Usage:
 * import { I } from '../components/icons';
 * <I name="lab" size={24} color={tokens.success} />
 * <IBg name="heart" size={20} color={tokens.error} />
 *
 * Two families, one system (icon rollout slice 1, owner-approved v7 frameless style, supersedes v5
 * 2026-12-10):
 *  - Medical/service names (30, see icons-artwork.ts) render as premium frameless
 *    layered-colour artwork on a 96 grid: the drawing alone, with NO halo,
 *    shadow, circle or light behind it, provider palette frozen exactly.
 *  - Every other name is a line glyph on one grid/stroke system: 24x24
 *    viewBox, 1.8 default stroke, round caps/joins, ~2 units of padding.
 *  - The line glyph is also the fallback for an artwork name at small sizes
 *    (<16) or in a monochrome/inverse context (explicit white / textInv),
 *    where full-colour artwork would be illegible or invisible; the caller
 *    API and every use site are unchanged.
 */
import React from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Path, Circle, Rect, Ellipse, G, Defs, LinearGradient, RadialGradient, Stop, Text as SvgText } from 'react-native-svg';
import { ARTWORK, ART_GRADIENTS, type ArtElement } from './icons-artwork';
import { useTheme } from '../context';
import { tokens } from '../theme/tokens';

interface IconProps {
 name: string;
 size?: number;
 color?: string;
 strokeWidth?: number;
 style?: any;
}

// ─── SVG Path Data (Lucide-inspired, stroke-based, 24x24 viewBox) ─────────
const PATHS = {
 // Navigation
 home: ['M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2V9z','M9 22V12h6v10'],
 calendar: ['M19 4H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2z','M16 2v4','M8 2v4','M3 10h18'],
 chat: ['M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2v10z'],
 wallet: ['M21 18V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2h14a2 2 0 002-2z','M21 12h-5a2 2 0 000 4h5'],
 settings: ['M12 15a3 3 0 100-6 3 3 0 000 6z','M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z'],
 bell: ['M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9','M13.73 21a2 2 0 01-3.46 0'],
 search: ['M11 19a8 8 0 100-16 8 8 0 000 16z','M21 21l-4.35-4.35'],
 // Actions
 plus: ['M12 5v14','M5 12h14'],
 edit: ['M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7','M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z'],
 close: ['M18 6L6 18','M6 6l12 12'],
 check: ['M20 6L9 17l-5-5'],
 back: ['M19 12H5','M12 19l-7-7 7-7'],
 forward: ['M5 12h14','M12 5l7 7-7 7'],
 filter: ['M22 3H2l8 9.46V19l4 2v-8.54L22 3z'],
 // Status
 online: ['M12 12m-4 0a4 4 0 108 0 4 4 0 10-8 0'],
 clock: ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M12 6v6l4 2'],
 refresh: ['M23 4v6h-6','M1 20v-6h6','M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15'],
 // Medical
 heart: ['M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z'],
 stethoscope: ['M5 3v5a4 4 0 008 0V3','M5 3H3.5M13 3h1.5','M9 12v3a5 5 0 005 5h1','M18.5 20.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z'],
 pill: ['M10.5 3.5l7 7a4.95 4.95 0 01-7 7l-7-7a4.95 4.95 0 017-7z','M7 7l7 7'],
 syringe: ['M18 2l4 4','M17 7l-9.5 9.5a2.12 2.12 0 01-3 0L3 15a2.12 2.12 0 010-3L12.5 2.5','M14 5l5 5','M5 19l-2.5 2.5'],
 testTube: ['M14.5 2v17.5c0 1.4-1.1 2.5-2.5 2.5S9.5 20.9 9.5 19.5V2','M8 2h8','M9.5 8h5','M9.5 12h5'],
 scan: ['M3 7V5a2 2 0 012-2h2','M17 3h2a2 2 0 012 2v2','M21 17v2a2 2 0 01-2 2h-2','M7 21H5a2 2 0 01-2-2v-2','M3 12h18'],
 prescription:['M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6z','M14 2v6h6','M12 11v6','M9 14h6'],
 bandage: ['M17.5 3.5l3 3L9 18a2.12 2.12 0 01-3 0l-2.5-2.5a2.12 2.12 0 010-3L15 1a2.12 2.12 0 012.5 2.5z','M8.5 8.5l7 7','M11 11h.01','M13.5 13.5h.01'],
 blood: ['M12 2l-5.5 9A6.5 6.5 0 0012 22a6.5 6.5 0 005.5-11L12 2z'],
 bone: ['M17 10c.7-.7 1.7-1 2.7-.7A3.5 3.5 0 1020 15c.3 1 0 2-.7 2.7a3.5 3.5 0 11-5-5L7 20.4a3.5 3.5 0 11-5-5C2.3 14.7 2 13.7 2.3 12.7A3.5 3.5 0 104 9c-.3-1 0-2 .7-2.7a3.5 3.5 0 115 5z'],
 brain: ['M9.5 3A3.5 3.5 0 006 6.5c-2 .5-3.5 2.3-3.5 4.5 0 1.5.7 2.8 1.8 3.6A4.5 4.5 0 006 21c2 0 3.5-1.6 3.5-3.5v-11A3.5 3.5 0 009.5 3z','M14.5 3A3.5 3.5 0 0118 6.5c2 .5 3.5 2.3 3.5 4.5 0 1.5-.7 2.8-1.8 3.6A4.5 4.5 0 0118 21c-2 0-3.5-1.6-3.5-3.5v-11A3.5 3.5 0 0114.5 3z'],
 tooth: ['M12 5.5C10 3.8 7 3.5 5.2 5.2 3.4 7 3.8 10 4.6 12.8c.7 2.4 1 5 1.6 7.4.3 1.3 2 1.5 2.6.3.8-1.7 1.2-3.5 3.2-3.5s2.4 1.8 3.2 3.5c.6 1.2 2.3 1 2.6-.3.6-2.4.9-5 1.6-7.4.8-2.8 1.2-5.8-.6-7.6C17 3.5 14 3.8 12 5.5z'],
 eye: ['M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z','M12 15a3 3 0 100-6 3 3 0 000 6z'],
 ear: ['M7 10a5.5 5.5 0 1111 0c0 4.5-4.5 5-4.5 9a3 3 0 11-6 0','M14.5 10a2.5 2.5 0 00-5 0c0 2 2 2.5 2 4.5'],
 // Documents
 document: ['M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6z','M14 2v6h6','M16 13H8','M16 17H8','M10 9H8'],
 upload: ['M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4','M17 8l-5-5-5 5','M12 3v12'],
 download: ['M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4','M7 10l5 5 5-5','M12 15V3'],
 camera: ['M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2v11z','M12 17a4 4 0 100-8 4 4 0 000 8z'],
 qr: ['M3 3h7v7H3z','M14 3h7v7h-7z','M3 14h7v7H3z','M14 14h3v3h-3z','M21 14v.01','M14 21v.01','M21 21v.01','M6.5 6.5h.01','M17.5 6.5h.01','M6.5 17.5h.01'],
 // Financial
 money: ['M12 2v20','M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6'],
 chart: ['M18 20V10','M12 20V4','M6 20v-6'],
 trendUp: ['M23 6l-9.5 9.5-5-5L1 18'],
 trendDown: ['M23 18l-9.5-9.5-5 5L1 6'],
 // Location
 pin: ['M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z','M12 13a3 3 0 100-6 3 3 0 000 6z'],
 map: ['M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4z','M8 2v16','M16 6v16'],
 delivery: ['M2 17V6a1 1 0 011-1h10v12','M13 10h4l4 4v3h-2','M2 17h2','M9 17h6','M6.5 19.5a2 2 0 100-4 2 2 0 000 4z','M17.5 19.5a2 2 0 100-4 2 2 0 000 4z'],
 // Security
 lock: ['M19 11H5a2 2 0 00-2 2v7a2 2 0 002 2h14a2 2 0 002-2v-7a2 2 0 00-2-2z','M7 11V7a5 5 0 0110 0v4'],
 shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z','M12 8v7','M8.5 11.5h7'],
 fingerprint: ['M12 11a3 3 0 013 3c0 2.5-.5 5-1.5 7','M9 14c0 3-.5 5.5-1.5 7.5','M12 8a6 6 0 016 6c0 2-.3 4-.8 6','M6.2 20A10 10 0 012 12a10 10 0 0120 0c0 1.5-.2 3-.5 4.5','M12 14v3'],
 // Misc
 star: ['M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z'],
 user: ['M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2','M12 11a4 4 0 100-8 4 4 0 000 8z'],
 users: ['M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2','M9 11a4 4 0 100-8 4 4 0 000 8z','M23 21v-2a4 4 0 00-3-3.87','M16 3.13a4 4 0 010 7.75'],
 bed: ['M2 5v14','M2 15h20v4','M22 15v-2a3 3 0 00-3-3H9v5','M2 11h4a3 3 0 013 3v1'],
 ambulance: ['M2 17V7a2 2 0 012-2h9v12','M13 10h4l4 4v3h-2','M2 17h2','M9 17h6','M6.5 19.5a2 2 0 100-4 2 2 0 000 4z','M17.5 19.5a2 2 0 100-4 2 2 0 000 4z','M7.5 8v5','M5 10.5h5'],
 surgery: ['M20 4c.5 5-2 10-7 13l-6 4','M20 4l-9 9','M7 17l-3.5 3.5a2.12 2.12 0 003 3L10 20'],
 emergency: ['M6 17a6 6 0 0112 0z','M4 20h16','M12 4V2','M4.9 6.9L3.5 5.5','M19.1 6.9l1.4-1.4','M12 11v3','M10.5 12.5h3'],
 logout: ['M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4','M16 17l5-5-5-5','M21 12H9'],
 power: ['M18.36 6.64a9 9 0 11-12.73 0','M12 2v10'],
 info: ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M12 16v-4','M12 8h.01'],
 help: ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3','M12 17h.01'],
 share: ['M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8','M16 6l-4-4-4 4','M12 2v13'],
 print: ['M6 9V2h12v7','M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2','M6 14h12v8H6v-8z'],
 phone: ['M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z'],
 email: ['M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z','M22 6l-10 7L2 6'],
 video: ['M23 7l-7 5 7 5V7z','M14 5H3a2 2 0 00-2 2v10a2 2 0 002 2h11a2 2 0 002-2V7a2 2 0 00-2-2z'],
 mic: ['M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z','M19 10v2a7 7 0 01-14 0v-2','M12 19v4','M8 23h8'],
 // Provider types
 doctor: ['M12 11a4 4 0 100-8 4 4 0 000 8z','M5 21v-1a7 7 0 0114 0v1','M9.5 15.5a2.5 2.5 0 005 0','M12 18v3'],
 facility: ['M4 21V5a2 2 0 012-2h8a2 2 0 012 2v16','M16 9h3a2 2 0 012 2v10','M2 21h20','M10 6v6','M7 9h6','M10 21v-3h2v3'],
 pharmacy: ['M4 21V10l8-6 8 6v11','M2 21h20','M12 10v7','M8.5 13.5h7'],
 lab: ['M14.5 2v17.5c0 1.4-1.1 2.5-2.5 2.5S9.5 20.9 9.5 19.5V2','M8 2h8','M9.5 8h5','M9.5 12h5'],
 radiology: ['M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z','M12 7v10','M12 9c-3 0-5 1.5-5 4M12 9c3 0 5 1.5 5 4','M12 14c-3 0-5 1.5-5 4M12 14c3 0 5 1.5 5 4'],
 nursing: ['M3 11l9-8 9 8','M5 9.5V21h14V9.5','M12 12v6','M9 15h6'],
 // Extra
 copy: ['M20 9h-7a2 2 0 00-2 2v7a2 2 0 002 2h7a2 2 0 002-2v-7a2 2 0 00-2-2z','M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1'],
 link: ['M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71','M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71'],
 sort: ['M11 5h10','M11 9h7','M11 13h4','M3 17l3 3 3-3','M6 18V4'],
 sun: ['M12 12m-4 0a4 4 0 108 0 4 4 0 10-8 0','M12 2v2','M12 20v2','M4.93 4.93l1.41 1.41','M17.66 17.66l1.41 1.41','M2 12h2','M20 12h2','M6.34 17.66l-1.41 1.41','M19.07 4.93l-1.41 1.41'],
 moon: ['M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z'],
 globe: ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M2 12h20','M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z'],
 briefcase: ['M16 20V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v16','M2 6h20v14a2 2 0 01-2 2H4a2 2 0 01-2-2V6z'],
 bookOpen: ['M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z','M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z'],
 // ─── Added for the zero-emoji purge (replacements for legacy emoji glyphs) ───
 eyeOff: ['M9.88 9.88a3 3 0 104.24 4.24','M6.61 6.61C4.16 8.06 2.36 10.44 1 12c1.73 2.44 4.94 6 11 6 1.9 0 3.65-.46 5.13-1.13','M10.73 5.08A10.7 10.7 0 0112 5c6.06 0 9.27 3.56 11 6-.6 1.08-1.5 2.28-2.72 3.37','M2 2l20 20'],
 alert: ['M12 9v4','M12 17h.01','M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z'],
 robot: ['M12 8V4H8','M4 8h16a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2v-8a2 2 0 012-2z','M8 14h.01','M16 14h.01','M9 18h6'],
 hourglass: ['M6 2h12','M6 22h12','M8 2v4l4 4 4-4V2','M8 22v-4l4-4 4 4v4'],
 pregnancy: ['M10 3a2.5 2.5 0 100 5 2.5 2.5 0 000-5z','M9 9c-2 3-2.5 7-2 12h7l-1.5-7c2.5-1 4-3.5 3.5-6C15.5 5.5 12 4.5 9 9z'],
 wrench: ['M14.7 6.3a4.5 4.5 0 00-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 006-6L14 13l-3-3 3.7-3.7z'],
 xRay: ['M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z','M12 6v12','M12 9c-3 0-5 1.5-5 4M12 9c3 0 5 1.5 5 4','M12 14c-3 0-5 1.5-5 4M12 14c3 0 5 1.5 5 4'],
 receipt: ['M4 2h16v20l-2-1-2 1-2-1-2 1-2-1-2 1-2-1-2 1z','M8 7h8','M8 11h8','M8 15h5'],
 baby: ['M12 10a4.5 4.5 0 100-9 4.5 4.5 0 000 9z','M12 1.5c.5-1 2-1.2 2.5-.2','M5 21c1-4.5 3.5-7 7-7s6 2.5 7 7','M10 6h.01','M14 6h.01'],
 smartphone: ['M7 2h10a2 2 0 012 2v16a2 2 0 01-2 2H7a2 2 0 01-2-2V4a2 2 0 012-2z','M12 18h.01'],
 play: ['M6 4l14 8-14 8z'],
 stop: ['M7 4h10a3 3 0 013 3v10a3 3 0 01-3 3H7a3 3 0 01-3-3V7a3 3 0 013-3z'],
 trash: ['M3 6h18','M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2','M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6','M10 11v6','M14 11v6'],
 lungs: ['M12 3v7','M12 10l-3 3M12 10l3 3','M8.5 12C6 13 4.5 16 4.5 19c0 1.7 1.3 2.5 3 2.5S10 20.5 10 19v-5.5c0-1-.5-1.7-1.5-1.5z','M15.5 12c2.5 1 4 4 4 7 0 1.7-1.3 2.5-3 2.5S14 20.5 14 19v-5.5c0-1 .5-1.7 1.5-1.5z'],
 // ─── Aliases & previously-missing names (were rendering as empty boxes) ────
 add: ['M12 5v14','M5 12h14'],
 addPhotoAlternate: ['M19 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V5a2 2 0 00-2-2z','M8.5 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3z','M21 15l-5-5L5 21','M12 5v6','M9 8h6'],
 'camera-outline': ['M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z','M12 17a4 4 0 100-8 4 4 0 000 8z'],
 chevronRight: ['M9 18l6-6-6-6'],
 event: ['M19 4H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2z','M16 2v4','M8 2v4','M3 10h18'],
 fileText: ['M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z','M14 2v6h6','M16 13H8','M16 17H8','M10 9H8'],
 folder: ['M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z'],
 image: ['M19 3H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V5a2 2 0 00-2-2z','M8.5 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3z','M21 15l-5-5L5 21'],
 inbox: ['M22 12h-6l-2 3h-4l-2-3H2','M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z'],
 list: ['M8 6h13','M8 12h13','M8 18h13','M3 6h.01','M3 12h.01','M3 18h.01'],
 location: ['M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z','M12 13a3 3 0 100-6 3 3 0 000 6z'],
 'map-pin': ['M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z','M12 13a3 3 0 100-6 3 3 0 000 6z'],
 mapPin: ['M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z','M12 13a3 3 0 100-6 3 3 0 000 6z'],
 payments: ['M21 18V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2h14a2 2 0 002-2z','M3 10h18','M7 15h4'],
 person: ['M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2','M12 11a4 4 0 100-8 4 4 0 000 8z'],
 'phone-off': ['M10.68 13.31a16 16 0 003.41 2.6l1.27-1.27a2 2 0 012.11-.45 12.84 12.84 0 002.81.7 2 2 0 011.72 2v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07','M4.73 4.18A19.79 19.79 0 002.11 4.2 2 2 0 004.1 6.38v-3a2 2 0 012-1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L5.09 7.85','M23 1l-22 22'],
 profile: ['M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2','M12 11a4 4 0 100-8 4 4 0 000 8z'],
 'qr-code-scanner': ['M3 7V5a2 2 0 012-2h2','M17 3h2a2 2 0 012 2v2','M21 17v2a2 2 0 01-2 2h-2','M7 21H5a2 2 0 01-2-2v-2','M7 7h4v4H7z','M13 7h4v4h-4z','M7 13h4v4H7z','M13 13h4v4h-4z'],
 radar: ['M12 12m-1 0a1 1 0 102 0 1 1 0 10-2 0','M12 12m-5 0a5 5 0 105.5 4.97','M12 12m-9 0a9 9 0 109.5 8.97','M12 12l7-7'],
 send: ['M22 2L11 13','M22 2l-7 20-4-9-9-4 22-7z'],
 time: ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M12 6v6l4 2'],
 timer: ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M12 6v6l4 2','M9 2h6'],
 trendingUp: ['M23 6l-9.5 9.5-5-5L1 18','M17 6h6v6'],
 'user-check': ['M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2','M8.5 11a4 4 0 100-8 4 4 0 000 8z','M17 8l2 2 4-4'],
 'user-x': ['M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2','M8.5 11a4 4 0 100-8 4 4 0 000 8z','M18 8l5 5','M23 8l-5 5'],
 verified: ['M12 2l2.4 2.4 3.3-.5.9 3.2 3 1.5-1.1 3.1 1.1 3.1-3 1.5-.9 3.2-3.3-.5L12 22l-2.4-2.4-3.3.5-.9-3.2-3-1.5 1.1-3.1-1.1-3.1 3-1.5.9-3.2 3.3.5z','M9 12l2 2 4-4'],
 'video-off': ['M16 16v1a2 2 0 01-2 2H3a2 2 0 01-2-2V7a2 2 0 012-2h2','M10.66 6H14a2 2 0 012 2v2.34l1 1L23 7v10','M1 1l22 22'],
 'alert-circle': ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M12 8v4','M12 16h.01'],
 'check-circle': ['M22 11.08V12a10 10 0 11-5.93-9.14','M22 4L12 14.01l-3-3'],
 // ─── Added for the icon-integrity pass (names screens already used that resolved to nothing) ───
 activity: ['M22 12h-4l-3 9L9 3l-3 9H2'],
 'log-out': ['M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4','M16 17l5-5-5-5','M21 12H9'],
 'credit-card': ['M4 5h16a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V7a2 2 0 012-2z','M2 10h20'],
 grid: ['M3 3h7v7H3z','M14 3h7v7h-7z','M14 14h7v7h-7z','M3 14h7v7H3z'],
 'mic-off': ['M2 2l20 20','M18.89 13.23A7.12 7.12 0 0019 12v-2','M5 10v2a7 7 0 0012 5','M15 9.34V5a3 3 0 00-5.94-.6','M9 9v3a3 3 0 005.12 2.12','M12 19v4','M8 23h8'],
 award: ['M12 14a6 6 0 100-12 6 6 0 000 12z','M15.48 12.89L17 22l-5-3-5 3 1.52-9.11'],
 male: ['M10 19a5 5 0 100-10 5 5 0 000 10z','M19 5l-5.4 5.4','M19 11V5','M13 5h6'],
 female: ['M12 13a5 5 0 100-10 5 5 0 000 10z','M12 13v8','M9 18h6'],
 'chevron-left': ['M15 18l-6-6 6-6'],
 'arrow-up-right': ['M7 7h10v10','M7 17L17 7'],
 'arrow-down-left': ['M17 7L7 17','M16 17H7V8'],
};

// ─── Main Icon Component (SVG) ────────────────────────────────────────────────
// Names screens pass that are spelled differently from the PATHS keys.
const ICON_ALIASES = {
  test_tube: 'testTube', trending_up: 'trendUp', orders: 'delivery', jobs: 'briefcase', drugs: 'pill',
  flask: 'testTube', notifications: 'bell', hospital: 'facility', checklist: 'list',
  dollarSign: 'money', truck: 'delivery', checkCircle: 'check-circle',
} as const;
const iconKey = (name: string): string => (ICON_ALIASES as Record<string, string>)[name] ?? name;

/** Every icon name that resolves to a real vector glyph (PATHS keys + aliases). */
export type IconName = keyof typeof PATHS | keyof typeof ICON_ALIASES;

const ART_TAGS: Record<string, React.ComponentType<Record<string, unknown>>> = {
 path: Path, circle: Circle, rect: Rect, ellipse: Ellipse, g: G, text: SvgText,
};

/** Render one artwork element; gradient refs are namespaced per icon so two
 *  artwork icons on one screen never share a gradient id. */
function artElement(el: ArtElement, icon: string, key: number): React.ReactNode {
 const [tag, attrs, body] = el;
 const Comp = ART_TAGS[tag];
 if (!Comp) return null;
 const props: Record<string, unknown> = { key };
 for (const [k, v] of Object.entries(attrs)) {
  const camel = k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  props[camel] = typeof v === 'string' ? v.replace('url(#', `url(#${icon}-`) : v;
 }
 const children = Array.isArray(body)
  ? body.map((c, i) => artElement(c, icon, i))
  : body;
 return React.createElement(Comp, props, children);
}

export function ArtworkIcon({ name, size, style }: { name: string; size: number; style?: any }) {
 const elements = ARTWORK[name];
 if (!elements) return <View style={{ width: size, height: size }} />;
 return (
 <View style={style}>
 <Svg width={size} height={size} viewBox="0 0 96 96">
 <Defs>
 {ART_GRADIENTS.map(([kind, id, stops]) => {
  const Grad = kind === 'radialGradient' ? RadialGradient : LinearGradient;
  const geo = kind === 'radialGradient'
   ? { cx: '30%', cy: '24%', r: '105%' }
   : { x1: '0', y1: '0', x2: '0.65', y2: '1' };
  return (
  <Grad key={id} id={`${name}-${id}`} {...geo}>
  {stops.map(([offset, colour]) => (
  <Stop key={offset} offset={offset} stopColor={colour} />
  ))}
  </Grad>
  );
 })}
 </Defs>
 {elements.map((el, i) => artElement(el, name, i))}
 </Svg>
 </View>
 );
}

/** True when `name` has premium artwork (medical/service set). */
export function hasArtwork(name: string): boolean {
 return !!ARTWORK[iconKey(name)];
}

export function I({ name, size = 22, color, strokeWidth = 1.8, style }: IconProps) {
 const { theme } = useTheme();
 const activeColor = color ?? theme.text;

 // Normalize icon names (aliases)
 const key = iconKey(name);

 // Premium artwork for the medical/service set, except where it cannot read:
 // tiny sizes, or a monochrome/inverse surface (explicit white / textInv),
 // which keeps the cleaned line glyph in the caller's colour.
 const bare = color?.replace('#', '').toLowerCase();
 const inverse = !!color && (color === theme.textInv || bare === 'fff' || bare === 'ffffff');
 if (ARTWORK[key] && size >= 16 && !inverse) {
  return <ArtworkIcon name={key} size={size} style={style} />;
 }

 const paths = (PATHS as Record<string, string[]>)[key];
 if (!paths) return <View style={{ width: size, height: size }} />;

 return (
 <View style={style}>
 <Svg width={size} height={size} viewBox="0 0 24 24"
 fill="none" stroke={activeColor} strokeWidth={strokeWidth}
 strokeLinecap="round" strokeLinejoin="round">
 {paths.map((d, i) => <Path key={i} d={d} />)}
 </Svg>
 </View>
 );
}

/** True when `name` resolves to a real vector icon (used to upgrade legacy
 *  text-rendered icon props to SVG without breaking unknown/legacy values). */
export function hasIcon(name: string): boolean {
 if (!name) return false;
 const key = iconKey(name);
 return !!(PATHS as Record<string, string[]>)[key] || !!ARTWORK[key];
}

// ─── Icon with Background Circle ──────────────────────────────────────────────
export function IBg({
 name, size = 20, color, bg, style,
}: IconProps & { bg?: string; style?: object }) {
 const { theme } = useTheme();
 const c = color ?? theme.primary;
 if (hasArtwork(name)) {
  return (
  <View style={[{ width: size * 2, height: size * 2, alignItems: 'center', justifyContent: 'center' }, style]}>
  <ArtworkIcon name={iconKey(name)} size={size * 1.7} />
  </View>
  );
 }
 return (
 <View style={[{
 width: size * 2,
 height: size * 2,
 borderRadius: size * 0.5,
 backgroundColor: bg ?? `${c}12`,
 alignItems: 'center',
 justifyContent: 'center',
 }, style]}>
 <I name={name} size={size} color={c} />
 </View>
 );
}

// ─── Provider Type Icon ───────────────────────────────────────────────────────
const PROV_COLORS: Record<string, string> = {
 doctor: tokens.success, facility: tokens.info, pharmacy: tokens.warning,
 lab: tokens.purple, radiology: tokens.mintDeep, nursing: tokens.pink,
};

export function ProviderIcon({ type, size = 24, style }: { type: string; size?: number; style?: object }) {
 const c = PROV_COLORS[type] ?? tokens.textTertiary;
 if (hasArtwork(type)) {
  return (
  <View style={[{ width: size * 2, height: size * 2, alignItems: 'center', justifyContent: 'center' }, style]}>
  <ArtworkIcon name={iconKey(type)} size={size * 1.7} />
  </View>
  );
 }
 return (
 <View style={[{
 width: size * 2, height: size * 2,
 borderRadius: size * 0.5,
 backgroundColor: `${c}12`,
 borderWidth: 1.5, borderColor: `${c}25`,
 alignItems: 'center', justifyContent: 'center',
 }, style]}>
 <I name={type} size={size} color={c} />
 </View>
 );
}

// ─── Nav Tab Icon ─────────────────────────────────────────────────────────────
export function NavIcon({
 name, active, activeColor = tokens.success, inactiveColor = tokens.textTertiary, size = 22,
}: { name: string; active: boolean; activeColor?: string; inactiveColor?: string; size?: number }) {
 return <I name={name} size={size} color={active ? activeColor : inactiveColor} strokeWidth={active ? 2.2 : 1.6} />;
}

// ─── Status Dot ───────────────────────────────────────────────────────────────
export function StatusDot({ status, size = 10 }: { status: 'online'|'offline'|'busy'|'away'; size?: number }) {
 const colors: Record<string, string> = { online:tokens.success, offline:tokens.textTertiary, busy:tokens.error, away:tokens.warning };
 return <View style={{ width:size, height:size, borderRadius:size/2, backgroundColor:colors[status]??tokens.textTertiary }} />;
}

// ─── Rating Stars (SVG) ──────────────────────────────────────────────────────
export function RatingStars({
 rating, max = 5, size = 16, color = tokens.warning, emptyColor = tokens.border,
}: { rating: number; max?: number; size?: number; color?: string; emptyColor?: string }) {
 return (
 <View style={{ flexDirection: 'row', gap: 2 }}>
 {Array.from({ length: max }).map((_, i) => (
 <Svg key={i} width={size} height={size} viewBox="0 0 24 24"
 fill={i < Math.floor(rating) ? color : 'none'}
 stroke={i < Math.floor(rating) ? color : emptyColor}
 strokeWidth={1.5}>
 <Path d={PATHS.star[0]} />
 </Svg>
 ))}
 </View>
 );
}
