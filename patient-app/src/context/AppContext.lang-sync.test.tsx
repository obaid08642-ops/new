import React from 'react';
import { act, renderHook } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { AppProvider, useApp } from './AppContext';
import { apiFetch, hasSession } from '../utils/api';

/** audit5 F-09: the language switch must also reach the server (PATCH /users/me { locale }),
 *  because notifications/e-mails render from the stored users.locale. Fire-and-forget:
 *  logged out it is a no-op, and a failed write never breaks the local switch. */

jest.mock('react-native-localize', () => ({ getLocales: () => [{ languageCode: 'ar' }] }));
jest.mock('../utils/api', () => ({ apiFetch: jest.fn(), hasSession: jest.fn() }));

const apiFetchMock = apiFetch as jest.Mock;
const hasSessionMock = hasSession as jest.Mock;

const wrapper = ({ children }: { children: React.ReactNode }) => <AppProvider>{children}</AppProvider>;

describe('setLang mirrors the choice to the server when signed in (audit5 F-09)', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    apiFetchMock.mockReset();
    hasSessionMock.mockReset();
  });
  afterEach(() => jest.restoreAllMocks());

  it('with a session, setLang fires PATCH /users/me with the new locale', async () => {
    hasSessionMock.mockResolvedValue(true);
    apiFetchMock.mockResolvedValue({});
    const { result } = await renderHook(() => useApp(), { wrapper });
    await act(async () => result.current.setLang('en'));
    expect(apiFetchMock).toHaveBeenCalledWith('/users/me', { method: 'PATCH', body: JSON.stringify({ locale: 'en' }) });
    expect(result.current.lang).toBe('en');
  });

  it('without a session, setLang writes nothing to the server', async () => {
    hasSessionMock.mockResolvedValue(false);
    const { result } = await renderHook(() => useApp(), { wrapper });
    await act(async () => result.current.setLang('ur'));
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(result.current.lang).toBe('ur');
  });

  it('a failed server write never breaks the local switch', async () => {
    hasSessionMock.mockResolvedValue(true);
    apiFetchMock.mockRejectedValue(new Error('500'));
    const { result } = await renderHook(() => useApp(), { wrapper });
    await act(async () => result.current.setLang('hi'));
    expect(result.current.lang).toBe('hi');
    expect(await AsyncStorage.getItem('@nabdah_language')).toBe('hi');
  });
});
