/**
 * @nabd/ui-native — the React Native entry point (12.A7).
 *
 * The same component roster as `@nabd/ui`, minus the two admin surfaces the spec
 * marks web-only, with the SAME prop names. `components/conformance.ts` is what
 * keeps that true, so this barrel is a list of what exists rather than a promise
 * about it.
 */

export { Icon, Illustration, Spinner, ILLUSTRATED_ICONS, ILLUSTRATION_NAMES, ILLUSTRATION_META, ILLUSTRATIONS, LINE_ICON_NAMES, ICON_TINT } from './Icon';
export { Button, IconButton } from './components/Button';
export { Segmented, Toggle, Radio, StatusChip } from './components/Controls';
export { DoctorCard, ProductCard, OfferCard, Timeline, ProgressRing } from './components/Cards';
export { Input, Select, Otp, Search, Stepper, SlotPicker } from './components/Inputs';
export {
  Avatar, Badge, BottomTabBar, Card, Chip, ListItem, MapPinCard, NavBar, PriceTag,
  Rating, SectionHeader, ServiceTile, Sidebar, Tabs,
} from './components/Surfaces';
export { FIcon } from './components/FIcon';
export { V7Icon } from './components/V7Icon';
export type { V7IconProps } from './components/V7Icon';
export { V7_ART_NAMES, V7_BY_FILL_ICON, V7_BY_LEGACY_NAME } from '../../ui/icons/v7-art';
export type { V7ArtName } from '../../ui/icons/v7-art';
export { BrandMark } from './components/BrandMark';
export type { BrandMarkProps, BrandName } from './components/BrandMark';
export { SocialMark } from './components/SocialMark';
export type { SocialMarkProps } from './components/SocialMark';
export { FILL_ICON_NAMES, FILL_ICON_PATHS, SERVICE_ICONS, SERVICE_TONES } from '../../ui/icons/fill';
export type { FillIconName, ServiceName, ServiceTone } from '../../ui/icons/fill';
export { EmptyState, ErrorState, OfflineState, Modal, Skeleton, Toast } from './components/Feedback';

// The shared motion of the native components (tokens `motion.*`; off with reduced motion). Native-only.
export { FadeIn, NATIVE_MOTION, PopIn, PopWhen, Pulse, countUpValue, reduceMotionNow, setReduceMotionForTest, staggerDelay, useCountUp } from './motion';

// Screen shells (DEVICE_STANDARD §1). Native-only layout, so not part of the cross-platform contract.
export * from './shells';

export type { IconName, LineIconName } from '../../ui/icons/names';
export type { IllustratedIcon } from '../../ui/icons/illustrated';
export type { IllustrationName } from '../../ui/icons/illustrations';
export * from '../../ui/components/contract';
