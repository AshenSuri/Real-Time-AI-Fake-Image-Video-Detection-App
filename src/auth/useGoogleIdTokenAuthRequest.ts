/**
 * Google OIDC auth using only the public `expo-auth-session` entry (no `providers/google` import).
 * Avoids Metro failing on `expo-auth-session/build/providers/Google.js` → `./ProviderUtils` on some installs.
 *
 * Logic aligned with expo-auth-session's Google provider (code flow + token exchange on native).
 */

import * as Application from 'expo-application';
import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import {
  AccessTokenRequest,
  AuthRequest,
  type AuthRequestConfig,
  type AuthRequestPromptOptions,
  type AuthSessionRedirectUriOptions,
  type AuthSessionResult,
  type DiscoveryDocument,
  Prompt,
  ResponseType,
  makeRedirectUri,
  useAuthRequestResult,
  useLoadedAuthRequest,
} from 'expo-auth-session';

const CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function convertBufferToString(buffer: Uint8Array): string {
  const state: string[] = [];
  for (let i = 0; i < buffer.byteLength; i += 1) {
    const index = buffer[i]! % CHARSET.length;
    state.push(CHARSET[index]!);
  }
  return state.join('');
}

function convertToUrlSafeString(b64: string): string {
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function generateRandom(size: number): string {
  const buffer = Crypto.getRandomValues(new Uint8Array(size));
  return convertBufferToString(buffer);
}

/** Same behavior as expo-auth-session PKCE helper (for OpenID `nonce` on implicit web flow). */
async function generateHexStringAsync(size: number): Promise<string> {
  const value = generateRandom(size);
  const buffer = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value, {
    encoding: Crypto.CryptoEncoding.HEX,
  });
  return convertToUrlSafeString(buffer);
}

const GOOGLE_WINDOW = { width: 515, height: 680 };

const GOOGLE_MIN_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
];

export const googleOAuthDiscovery: DiscoveryDocument = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
  userInfoEndpoint: 'https://openidconnect.googleapis.com/v1/userinfo',
};

function applyRequiredScopes(scopes: string[] | undefined, required: string[]): string[] {
  return [...new Set([...(scopes ?? []), ...required])];
}

function assertClientId(idName: string, value: string | undefined, provider: string): asserts value is string {
  if (typeof value === 'undefined') {
    throw new Error(`Client Id property \`${idName}\` must be defined to use ${provider} auth on this platform.`);
  }
}

export type GoogleIdTokenAuthConfig = {
  webClientId?: string;
  iosClientId?: string;
  androidClientId?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  scopes?: string[];
  language?: string;
  loginHint?: string;
  selectAccount?: boolean;
  shouldAutoExchangeCode?: boolean;
  responseType?: ResponseType;
  extraParams?: Record<string, string>;
};

class GoogleAuthRequest extends AuthRequest {
  private nonce?: string;

  constructor({
    language,
    loginHint,
    selectAccount,
    extraParams = {},
    clientSecret,
    ...config
  }: GoogleIdTokenAuthConfig & AuthRequestConfig) {
    const inputParams: Record<string, string> = { ...extraParams };
    if (language) inputParams.hl = language;
    if (loginHint) inputParams.login_hint = loginHint;
    if (selectAccount) inputParams.prompt = Prompt.SelectAccount;

    const scopes = applyRequiredScopes(config.scopes, GOOGLE_MIN_SCOPES);
    const isImplicit =
      config.responseType === ResponseType.Token || config.responseType === ResponseType.IdToken;
    if (isImplicit) {
      config.usePKCE = false;
    }
    let inputClientSecret: string | undefined;
    if (config.responseType && config.responseType !== ResponseType.Code) {
      inputClientSecret = clientSecret;
    }
    super({
      ...config,
      clientSecret: inputClientSecret,
      scopes,
      extraParams: inputParams,
    });
  }

  async getAuthRequestConfigAsync(): Promise<AuthRequestConfig> {
    const { extraParams = {}, ...config } = await super.getAuthRequestConfigAsync();
    if (config.responseType === ResponseType.IdToken && !extraParams.nonce && !this.nonce) {
      if (!this.nonce) {
        this.nonce = await generateHexStringAsync(16);
      }
      extraParams.nonce = this.nonce;
    }
    return {
      ...config,
      extraParams,
    };
  }
}

function useGoogleAuthRequestCore(
  config: Partial<GoogleIdTokenAuthConfig>,
  redirectUriOptions: Partial<AuthSessionRedirectUriOptions> = {},
): [
  GoogleAuthRequest | null,
  AuthSessionResult | null,
  (options?: AuthRequestPromptOptions) => Promise<AuthSessionResult>,
] {
  const clientId = useMemo(() => {
    const propertyName = Platform.select({
      ios: 'iosClientId' as const,
      android: 'androidClientId' as const,
      default: 'webClientId' as const,
    });
    const id =
      propertyName === 'iosClientId'
        ? config.iosClientId ?? config.clientId
        : propertyName === 'androidClientId'
          ? config.androidClientId ?? config.clientId
          : config.webClientId ?? config.clientId;
    assertClientId(propertyName, id, 'Google');
    return id;
  }, [config.iosClientId, config.androidClientId, config.webClientId, config.clientId]);

  const responseType = useMemo(() => {
    if (typeof config.responseType !== 'undefined') {
      return config.responseType;
    }
    const isInstalledApp = Platform.OS !== 'web';
    if (config.clientSecret || isInstalledApp) {
      return ResponseType.Code;
    }
    return ResponseType.Token;
  }, [config.responseType, config.clientSecret]);

  const redirectUri = useMemo(() => {
    if (typeof config.redirectUri !== 'undefined') {
      return config.redirectUri;
    }
    return makeRedirectUri({
      native: `${Application.applicationId}:/oauthredirect`,
      ...redirectUriOptions,
    });
  }, [config.redirectUri, redirectUriOptions]);

  const extraParams = useMemo(() => {
    const output: Record<string, string> = { ...(config.extraParams || {}) };
    if (config.language) {
      output.hl = config.language;
    }
    if (config.loginHint) {
      output.login_hint = config.loginHint;
    }
    if (config.selectAccount) {
      output.prompt = Prompt.SelectAccount;
    }
    return output;
  }, [config.extraParams, config.language, config.loginHint, config.selectAccount]);

  const request = useLoadedAuthRequest(
    {
      ...config,
      responseType,
      extraParams,
      clientId,
      redirectUri,
    },
    googleOAuthDiscovery,
    GoogleAuthRequest,
  );

  const [result, promptAsync] = useAuthRequestResult(request, googleOAuthDiscovery, {
    windowFeatures: GOOGLE_WINDOW,
  });

  const [fullResult, setFullResult] = useState<AuthSessionResult | null>(null);

  const shouldAutoExchangeCode = useMemo(() => {
    if (typeof config.shouldAutoExchangeCode !== 'undefined') {
      return config.shouldAutoExchangeCode;
    }
    return (
      result?.type === 'success' &&
      Boolean(result.params.code) &&
      !(result as { authentication?: unknown }).authentication
    );
  }, [config.shouldAutoExchangeCode, result?.type, result]);

  useEffect(() => {
    let alive = true;
    if (shouldAutoExchangeCode && result?.type === 'success') {
      const exchangeRequest = new AccessTokenRequest({
        clientId,
        clientSecret: config.clientSecret,
        redirectUri,
        scopes: config.scopes,
        code: result.params.code,
        extraParams: {
          code_verifier: request?.codeVerifier || '',
        },
      });
      exchangeRequest.performAsync(googleOAuthDiscovery).then((authentication) => {
        if (!alive) return;
        setFullResult({
          ...result,
          params: {
            id_token: authentication?.idToken || '',
            access_token: authentication.accessToken,
            ...result.params,
          },
          authentication,
        });
      });
    } else {
      setFullResult(result);
    }
    return () => {
      alive = false;
    };
  }, [
    clientId,
    redirectUri,
    shouldAutoExchangeCode,
    config.clientSecret,
    config.scopes?.join(','),
    request?.codeVerifier,
    result,
  ]);

  return [request, fullResult, promptAsync];
}

/**
 * Same role as `Google.useIdTokenAuthRequest` from `expo-auth-session/providers/google`.
 */
export function useGoogleIdTokenAuthRequest(
  config: Partial<GoogleIdTokenAuthConfig>,
  redirectUriOptions: Partial<AuthSessionRedirectUriOptions> = {},
): [
  GoogleAuthRequest | null,
  AuthSessionResult | null,
  (options?: AuthRequestPromptOptions) => Promise<AuthSessionResult>,
] {
  const isWebAuth = Platform.OS === 'web';
  return useGoogleAuthRequestCore(
    {
      ...config,
      responseType:
        !config.clientSecret && isWebAuth ? ResponseType.IdToken : config.responseType,
    },
    redirectUriOptions,
  );
}
