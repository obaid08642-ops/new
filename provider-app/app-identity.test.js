const fs = require('node:fs');
const path = require('node:path');

// Provider app identity guard (owner decisions 2026-12-10): the provider app
// is "Nabd Doctor" with the noon+stethoscope mark, distinct from the patient
// app's plain noon. Pins the display name across config + store listings and
// the icon asset contract Expo/store submission relies on.
describe('Nabd Doctor provider identity', () => {
  const root = process.cwd();
  const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;

  const pngSize = (file) => {
    const buf = fs.readFileSync(path.join(root, file));
    expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
  };

  it('display name is Nabd Doctor; slug/scheme/bundle ids unchanged', () => {
    expect(config.name).toBe('Nabd Doctor');
    expect(config.slug).toBe('nabd-plus-provider');
    expect(config.scheme).toBe('nabdplus-provider');
    expect(config.ios.bundleIdentifier).toBe('com.nabd.provider');
    expect(config.android.package).toBe('com.nabd.provider');
  });

  it('store listing titles carry the Nabd Doctor name in every market/locale', () => {
    const titles = {
      'sa/en': 'Nabd Doctor', 'eg/en': 'Nabd Doctor', 'sa/fil': 'Nabd Doctor',
      'sa/ar': 'نبض دكتور', 'eg/ar': 'نبض دكتور',
    };
    for (const [key, title] of Object.entries(titles)) {
      const [market, locale] = key.split('/');
      const listing = JSON.parse(
        fs.readFileSync(path.join(root, 'store-listing', market, `${locale}.json`), 'utf8'));
      expect(listing.title).toBe(title);
      expect(listing.fullDescription).not.toContain('Nabd Plus Provider');
      expect(listing.fullDescription).not.toContain('نبض بلس للمزودين');
    }
  });

  it('icon assets match the Expo/store contract', () => {
    // iOS icon: 1024x1024, no alpha (colorType 2 = RGB)
    expect(pngSize('assets/icon.png')).toEqual({ width: 1024, height: 1024, colorType: 2 });
    expect(config.icon).toBe('./assets/icon.png');
    // Android adaptive foreground: 1024x1024 with alpha (colorType 6 = RGBA)
    expect(pngSize('assets/adaptive-icon.png')).toEqual({ width: 1024, height: 1024, colorType: 6 });
    expect(config.android.adaptiveIcon.foregroundImage).toBe('./assets/adaptive-icon.png');
    expect(config.android.adaptiveIcon.backgroundColor).toBe('#FF4B55');
    // Notification silhouette + splash keep their canvases
    expect(pngSize('assets/notification-icon.png')).toEqual({ width: 1024, height: 1024, colorType: 6 });
    expect(pngSize('assets/splash.png')).toEqual({ width: 1242, height: 2688, colorType: 2 });
  });
});
