jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../../context', () => {
  const theme = new Proxy({}, { get: () => 'transparent' });
  return {
    useTheme: () => ({ theme, isDark: false }),
    useLang: () => ({ lang: 'en', isRTL: false, t: (k: string, p?: Record<string, string | number>) => require('../../../test-utils/langStrings').tFor('en')(k, p) }),
    useAuth: () => ({ user: { displayName: 'Dr Test' } }),
    useToast: () => ({ show: jest.fn() }),
  };
});
jest.mock('../../../api/client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react-native';
import client from '../../../api/client';
import { ProviderWalletScreen } from '../shared/ProviderWalletScreen';
import { RevenueInsights } from '../blueprint/RevenueInsights';
import { buildProfilePatch } from '../shared/ProviderProfileEditor';

const get = client.get as jest.Mock;

beforeEach(() => {
  get.mockReset();
  get.mockImplementation((url: string) => {
    if (url === '/provider/payouts/balance') return Promise.resolve({ data: { available: 120, pending: 5, locked: 0, lifetime_earned: 900 } });
    if (url === '/provider/wallet/transactions') return Promise.resolve({ data: [] });
    if (url === '/provider/me') return Promise.resolve({ data: { profile: {} } });
    if (url === '/provider/stats/revenue') return Promise.resolve({ data: { currency: 'SAR', months: [{ month: '2026-10', earned: 100, refunded: 0, net: 100 }, { month: '2026-11', earned: 300.5, refunded: 50.25, net: 250.25 }], total: { earned: 400.5, refunded: 50.25, net: 350.25 } } });
    if (url === '/provider/ops/wallet/ledger') return Promise.resolve({ data: { transactions: [], summary: { pending: 0, balance: 0 } } });
    return Promise.reject(new Error('unexpected ' + url));
  });
});

describe('ProviderWalletScreen is the one wallet (M3)', () => {
  it('shows the balance from the payouts ledger and no "Dues" figure', async () => {
    await render(<ProviderWalletScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(screen.getByText(/120/)).toBeTruthy());
    expect(screen.queryByText(/Dues/i)).toBeNull();
  });

  it('as the embedded tab it has no back button, and links to the revenue report only when asked', async () => {
    await render(<ProviderWalletScreen embedded revenueRoute="revenue_insights" onNavigate={() => {}} />);
    await waitFor(() => expect(screen.getByText(/120/)).toBeTruthy());
    expect(screen.queryByTestId('nheader-bar')).toBeNull();
    expect(screen.getByText('Revenue Insights & Reports')).toBeTruthy();
  });

  it('as a stack route it keeps the back button and no revenue link', async () => {
    await render(<ProviderWalletScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(screen.getByText(/120/)).toBeTruthy());
    expect(screen.getByTestId('nheader-bar')).toBeTruthy();
    expect(screen.queryByText('Revenue Insights & Reports')).toBeNull();
  });
});

describe('RevenueInsights is one screen with a role header (M4)', () => {
  it('uses the same calls for a provider and for a facility', async () => {
    await render(<RevenueInsights onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText('Revenue Insights')).toBeTruthy());
    expect(get).toHaveBeenCalledWith('/provider/ops/wallet/ledger');
    expect(get).toHaveBeenCalledWith('/provider/stats/revenue', { params: { months: 24 } });
  });

  it('shows the net revenue of the newest month from the server aggregate (refunds netted), not a sum on the phone', async () => {
    await render(<RevenueInsights onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText(/250\.25/)).toBeTruthy());
  });

  // Order g: the breakdowns and the pending / balance figures are aggregated by the server over the whole period, not on the phone from its newest ledger rows.
  it('draws the service breakdown, the movement breakdown and the wallet figures from the server aggregate', async () => {
    const base = get.getMockImplementation() as (url: string, cfg?: any) => Promise<any>;
    get.mockImplementation((url: string, cfg?: any) => {
      if (url === '/provider/stats/revenue') {
        const reply = { currency: 'SAR', months: [{ month: '2026-11', earned: 300, refunded: 0, net: 300 }], total: { earned: 300, refunded: 0, net: 300 },
          by_service: [{ key: 'lab_booking', amount: 210 }, { key: 'appointment', amount: 90 }],
          by_type: [{ key: 'provider_earning', amount: 300 }, { key: 'commission', amount: 100 }],
          wallet: { earned: 5000, paid: 1000, pending: 77, balance: 4000 } };
        return Promise.resolve({ data: reply });
      }
      return base(url, cfg);
    });
    await render(<RevenueInsights onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText('Lab')).toBeTruthy());            // lab_booking, labelled (no ledger rows at all: the ledger mock is empty)
    expect(screen.getByText('Appointments')).toBeTruthy();
    expect(screen.getByText('Service earnings')).toBeTruthy();                     // by_type provider_earning
    expect(screen.getByText('Platform commission')).toBeTruthy();
    expect(screen.getByText('77')).toBeTruthy();                                   // wallet.pending, the ledger summary says 0
    expect(screen.getByText('4,000')).toBeTruthy();                                // wallet.balance
    expect(get).toHaveBeenCalledWith('/provider/stats/revenue', { params: { months: 1 } });   // the breakdowns ask for the selected period
  });

  it('only the header differs for a facility', async () => {
    await render(<RevenueInsights role="facility" onBack={() => {}} />);
    await waitFor(() => expect(screen.getByText('Unified Financial Reports')).toBeTruthy());
    expect(get).toHaveBeenCalledWith('/provider/ops/wallet/ledger');
    expect(get).toHaveBeenCalledWith('/provider/stats/revenue', { params: { months: 24 } });
  });
});

describe('buildProfilePatch sends only what changed (M8)', () => {
  const base = {
    nameAr: 'د', nameEn: 'Dr', descAr: '', descEn: '', website: '', exp: '5', specialty: 'Cardiology', degree: 'MD', licence: 'LIC-0',
    avatarId: '', pin: { lat: 1, lng: 2 }, radius: '10', fee: '0', active: false, social: '',
    education: [] as Array<{ university: string; graduation_year: string; fellowship_board: string }>,
    procedures: [] as Array<{ name_ar: string; name_en: string; price: string }>,
    followUpPrice: '', followUpWindow: '',
  };

  it('is empty when nothing changed', () => {
    expect(buildProfilePatch(base, { ...base }, 'doctor')).toEqual({});
  });

  it('sends doctor fields from the profile section and location fields from the location section', () => {
    const cur = { ...base, nameEn: 'Dr X', exp: '7', radius: '15', pin: { lat: 3, lng: 4 } };
    expect(buildProfilePatch(base, cur, 'doctor')).toEqual({
      display_name_en: 'Dr X', years_of_experience: 7, max_delivery_radius_km: 15, geo: { lat: 3, lng: 4 },
    });
  });

  it('a nurse never sends doctor-only or location fields', () => {
    const cur = { ...base, exp: '9', specialty: 'x', radius: '99', nameEn: 'N' };
    expect(buildProfilePatch(base, cur, 'nursing')).toEqual({ display_name_en: 'N' });
  });

  it('other roles edit profile + public, never doctor-only or location fields', () => {
    const cur = { ...base, nameEn: 'Lab X', exp: '9', specialty: 'x', radius: '99', licence: 'LIC-1', active: true, social: ' https://x.example ' };
    expect(buildProfilePatch(base, cur, 'other')).toEqual({ display_name_en: 'Lab X', medical_license_number: 'LIC-1', public_eligibility: true, social: { website: 'https://x.example' } });
  });

  it('a changed licence number is sent as the credential field', () => {
    expect(buildProfilePatch(base, { ...base, licence: 'LIC-2' }, 'doctor')).toEqual({ medical_license_number: 'LIC-2' });
  });
});
