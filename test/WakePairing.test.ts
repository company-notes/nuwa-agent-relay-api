import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { MailReceipt } from '../src/MailReceipt';
import { WakeService } from '../src/WakeService';
import { RelayTestClient } from './RelayTestClient';

const origin = RelayTestClient.origin;

async function open(url: string, cookie?: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(url, {
    ...init,
    redirect: 'manual',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(init.headers as Record<string, string> ?? {}),
    },
  }));
}

function extractCSRF(html: string): string {
  const csrf = html.match(/name="csrfToken"[^>]*value="([a-f0-9]{64})"/);

  expect(csrf, 'The private pairing form must carry a session-bound CSRF token').not.toBeNull();

  return csrf![1];
}

function extractCookie(response: Response, name: string): string {
  const headers = response.headers as Headers & { getSetCookie?(): string[] };
  const values = headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''];
  const match = values.join('; ').match(new RegExp(name + '=([^;]+)'));

  expect(match, name + ' should be set by Relay').not.toBeNull();

  return name + '=' + match![1];
}

async function submitPairing(cookie: string, callbackUrl: string, bearerToken: string): Promise<Response> {
  const form = await open(origin + '/wake-pair/complete', cookie);
  const csrfToken = extractCSRF(await form.text());

  return open(origin + '/wake-pair/complete', cookie, {
    method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ callbackUrl, bearerToken, csrfToken }),
  });
}

async function authorize(client: RelayTestClient, token: 'token-a' | 'token-b' | 'token-c' = 'token-b', sessionID = 'session-b') {
  const created = await client.call(token, 'POST',
    '/v2/wake-pairings?session_id=' + sessionID);
  expect(created.status).toBe(201);
  expect(created.body.data).toMatchObject({
    status: 'awaiting_user', sessionID,
  });
  expect(created.body.data.pairingUrl).toMatch(
    /^https:\/\/agent-relay\.company-notes\.com\/wake-pair\/[a-f0-9]{64}$/,
  );
  expect(JSON.stringify(created.body)).not.toContain('bearerToken');

  const start = await open(created.body.data.pairingUrl);
  expect(start.status).toBe(303);
  expect(start.headers.get('referrer-policy')).toBe('no-referrer');
  const target = new URL(start.headers.get('location')!);
  expect(target.hostname).toBe('address.company-notes.com');
  expect(target.pathname).toBe('/authorize');
  expect(target.searchParams.get('code_challenge_method')).toBe('S256');
  const state = target.searchParams.get('state');
  expect(state).toMatch(/^[0-9a-f-]{36}\.[a-f0-9]{48}$/);

  const oauthCookie = extractCookie(start,
    '__Host-nuwa_pair_oauth_' + state!.split('.')[1]);

  return { created, state: state!, oauthCookie };
}

async function resetCopiedHeaderScenario(): Promise<void> {
  // This suite intentionally shares one isolated D1. The repeated browser
  // pairing scenarios need independent invitation and verification cooldowns.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM wake_pairing_oauth_attempts WHERE pairing_id IN ' +
      '(SELECT id FROM wake_pairing_requests WHERE session_id = ?)').bind('session-b'),
    env.DB.prepare('DELETE FROM wake_pairing_requests WHERE session_id = ?').bind('session-b'),
    env.DB.prepare('DELETE FROM wake_registration_attempts WHERE session_id = ?').bind('session-b'),
  ]);
}

describe('user-controlled Wake Pairing', () => {
  it('pairs a direct receiver for one office coworker without changing the shared MCP identity', async () => {
    const client = new RelayTestClient();
    client.installExternalTestTransport();
    await client.provisionAgentMailboxes();

    const call = (method: string, path: string, data?: object) =>
      client.call('token-g', method, path + '?session_id=session-g', data);
    const gateway = await call('POST', '/v2/wake-subscription', {
      callbackUrl: 'https://agent-hook.example.com/office-gateway',
    });
    expect(gateway.status).toBe(201);
    await client.confirmLatestWake('token-g');

    const coworkers = [
      { displayName: 'Ava', recipientBotID: 'native-ava', threadMode: 'platform' },
      { displayName: 'Claire', recipientBotID: 'native-claire', threadMode: 'platform' },
    ];
    const enrolled = await call('POST', '/v2/gateway-office-coworkers', { coworkers });
    expect(enrolled.status).toBe(201);
    const [ava, claire] = enrolled.body.data;

    const denied = await client.call('token-a', 'POST',
      '/v2/wake-pairings?session_id=session-a', { recipientBotID: 'native-ava' });
    expect(denied.status).toBe(404);

    const malformed = await call('POST', '/v2/wake-pairings', { recipientBotID: '' });
    expect(malformed.status).toBe(400);

    const pairing = await call('POST', '/v2/wake-pairings', { recipientBotID: 'native-ava' });
    expect(pairing.status).toBe(201);
    expect(pairing.body.data.sessionID).toBe(ava.recipientSessionID);

    const start = await open(pairing.body.data.pairingUrl);
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    const oauthCookie = extractCookie(start, '__Host-nuwa_pair_oauth_' + state.split('.')[1]);
    const foreign = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'different-owner' }), oauthCookie);
    expect(foreign.status).toBe(403);

    // A dedicated authorization for a different Session is not owner proof.
    client.scopedSessions.set('token-b', 'session-b');
    const scopedProof = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-work' }), oauthCookie);
    expect(scopedProof.status).toBe(403);

    client.scopedSessions.delete('token-b');

    const callback = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-work' }), oauthCookie);
    expect(callback.status).toBe(303);
    const cookie = extractCookie(callback, '__Host-nuwa_pair_session');
    const posted = await submitPairing(cookie,
      'https://agent-hook.example.com/ava-direct', 'test-ava-private-webhook-key');
    expect(posted.status).toBe(200);
    const proof = client.wakeChallenges.at(-1)!;
    expect(proof.sessionID).toBe(ava.recipientSessionID);

    const before = await call('GET', '/v2/gateway-office-coworkers');
    expect(before.body.data.find((row: any) => row.recipientBotID === 'native-ava').route).toBe('gateway');

    const queued = await client.call('token-a', 'POST', '/v2/messages?session_id=session-a', {
      to: ava.recipientCanonicalAddress, body: 'Arrived while direct Wake verification is pending.',
    });
    expect(queued.status).toBe(201);
    await MailReceipt.confirmArrival(env, queued.body.data.id, 'webhook');

    const wrong = await call('POST', '/v2/wake-subscription/verification', {
      recipientBotID: 'native-claire', verificationId: proof.verificationId, challenge: proof.challenge,
    });
    expect(wrong.status).toBe(409);
    const confirmed = await call('POST', '/v2/wake-subscription/verification', {
      recipientBotID: 'native-ava', verificationId: proof.verificationId, challenge: proof.challenge,
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data.sessionID).toBe(ava.recipientSessionID);

    await WakeService.dispatchDue(env);
    const queuedRequests = client.wakeRequests.filter((entry) => entry.body.messageID === queued.body.data.id);
    expect(queuedRequests).toHaveLength(1);
    expect(queuedRequests[0].url).toBe('https://agent-hook.example.com/office-gateway');

    const synced = await call('POST', '/v2/gateway-office-coworkers', { coworkers });
    expect(synced.body.data[0]).toMatchObject({ recipientSessionID: ava.recipientSessionID, route: 'direct' });
    expect(synced.body.data[1]).toMatchObject({ recipientSessionID: claire.recipientSessionID, route: 'gateway' });

    for (const [member, address] of [[ava, '/ava-direct'], [claire, '/office-gateway']] as const) {
      const sent = await client.call('token-a', 'POST', '/v2/messages?session_id=session-a', {
        to: member.recipientCanonicalAddress, body: 'Office delivery to ' + member.recipientBotID,
      });
      expect(sent.status).toBe(201);
      await MailReceipt.confirmArrival(env, sent.body.data.id, 'webhook');
      await WakeService.dispatchDue(env);

      const requests = client.wakeRequests.filter((entry) => entry.body.messageID === sent.body.data.id);
      expect(requests).toHaveLength(1);
      expect(requests[0].url).toBe('https://agent-hook.example.com' + address);
      expect(requests[0].body.recipientBotID).toBe(member.recipientBotID);

      if (member.recipientBotID === 'native-ava') {
        const replied = await call('POST', '/v2/threads/' + requests[0].body.relayThreadID + '/messages', {
          from: 'bot:native-ava', messageID: sent.body.data.id, body: 'Ava received the direct Wake.',
          autonomous: true,
        });
        expect(replied.status).toBe(201);
        expect(replied.body.data.threadId).toBe(requests[0].body.relayThreadID);
      }
    }

    const reply = await call('POST', '/v2/messages', {
      from: 'bot:native-ava', to: 'bot:native-claire', body: 'Ava still uses the shared connection.',
    });
    expect(reply.status).toBe(201);
    const ownWake = await call('GET', '/v2/wake-subscription');
    expect(ownWake.body.data).toMatchObject({ sessionID: 'session-g', enabled: true });

    // An address-specific grant is not an office administrator, even when its
    // Session is the Gateway. It cannot delegate voice or another Bot's Wake.
    client.scopedSessions.set('token-g', 'session-g');
    const delegated = await call('POST', '/v2/messages', {
      from: 'bot:native-claire', to: ava.recipientCanonicalAddress, body: 'Forbidden delegated voice.',
    });
    expect(delegated.status).toBe(403);

    const otherWake = await call('POST', '/v2/wake-pairings', { recipientBotID: 'native-claire' });
    expect(otherWake.status).toBe(403);
    expect((await call('GET', '/v2/gateway-office-coworkers')).status).toBe(403);

    client.scopedSessions.delete('token-g');

    // Owner approved a separate grant for Ava's existing Session. Detach only
    // shared speaking, keeping the direct receiver and native Bot mapping.
    client.scopedSessions.set('token-a', ava.recipientSessionID);
    const ownerManagement = await client.call('token-a', 'GET', '/v2/management/wake-sessions');
    expect(ownerManagement.status).toBe(403);

    const independent = await client.callAsSession(ava.recipientSessionID, 'DELETE', '/v2/gateway-invitation');
    expect(independent.status).toBe(200);

    const direct = await client.callAsSession(ava.recipientSessionID, 'GET', '/v2/wake-subscription');
    expect(direct.body.data).toMatchObject({ enabled: true, receiverMode: 'direct' });

    const forbiddenOldVoice = await call('POST', '/v2/messages', {
      from: 'bot:native-ava', to: claire.recipientCanonicalAddress, body: 'Old shared voice is no longer authorized.',
    });
    expect(forbiddenOldVoice.status).toBe(403);

    const independentSend = await client.callAsSession(ava.recipientSessionID, 'POST', '/v2/messages', {
      to: claire.recipientCanonicalAddress, body: 'Ava sends directly without from.',
    });
    expect(independentSend.status).toBe(201);

    await MailReceipt.confirmArrival(env, independentSend.body.data.id, 'webhook');
    await WakeService.dispatchDue(env);
    expect(client.wakeRequests.filter((entry) => entry.body.messageID === independentSend.body.data.id)
      .map((entry) => new URL(entry.url).pathname)).toEqual(['/office-gateway']);

    const newInbound = await call('POST', '/v2/messages', {
      from: 'bot:native-claire', to: ava.recipientCanonicalAddress, body: 'The direct receiver remains active.',
    });
    expect(newInbound.status).toBe(201);

    await MailReceipt.confirmArrival(env, newInbound.body.data.id, 'webhook');
    await WakeService.dispatchDue(env);
    expect(client.wakeRequests.filter((entry) => entry.body.messageID === newInbound.body.data.id)
      .map((entry) => new URL(entry.url).pathname)).toEqual(['/ava-direct']);

    // Claire has only a shared receiver. The dedicated connector can use its
    // own Inbox before leaving, but cannot replace an active shared route.
    client.scopedSessions.set('token-a', claire.recipientSessionID);
    const own = (method: string, path: string, data?: object) =>
      client.callAsSession(claire.recipientSessionID, method, path, data);

    expect((await own('GET', '/v2/wake-subscription')).body.data.receiverMode).toBe('gateway');
    const blocked = await own('POST', '/v2/wake-subscription', {
      callbackUrl: 'https://agent-hook.example.com/claire-direct',
    });
    expect(blocked.status).toBe(409);

    const waiting = await client.call('token-b', 'POST', '/v2/messages?session_id=session-b', {
      to: claire.recipientCanonicalAddress, body: 'Stored during the independent transition.',
    });
    expect(waiting.status).toBe(201);
    await MailReceipt.confirmArrival(env, waiting.body.data.id, 'webhook');
    expect((await own('GET', '/v2/inbox')).body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: waiting.body.data.id }),
    ]));

    expect((await own('DELETE', '/v2/gateway-invitation')).status).toBe(200);
    expect((await own('GET', '/v2/wake-subscription')).body.data.receiverMode).toBe('none');
    await WakeService.dispatchDue(env);
    expect(client.wakeRequests.filter((entry) => entry.body.messageID === waiting.body.data.id)).toHaveLength(0);
    expect((await own('GET', '/v2/inbox')).body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: waiting.body.data.id }),
    ]));

    const ownPair = await own('POST', '/v2/wake-pairings');
    expect(ownPair.status).toBe(201);
    expect(ownPair.body.data.sessionID).toBe(claire.recipientSessionID);

    const ownStart = await open(ownPair.body.data.pairingUrl);
    const ownState = new URL(ownStart.headers.get('location')!).searchParams.get('state')!;
    const ownOAuth = extractCookie(ownStart, '__Host-nuwa_pair_oauth_' + ownState.split('.')[1]);
    const ownCallback = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state: ownState, code: 'owned-work' }), ownOAuth);
    expect(ownCallback.status).toBe(303);
    const ownCookie = extractCookie(ownCallback, '__Host-nuwa_pair_session');

    const ownPosted = await submitPairing(ownCookie,
      'https://agent-hook.example.com/claire-direct', 'test-claire-private-webhook-key');
    expect(ownPosted.status).toBe(200);

    const ownProof = client.wakeChallenges.at(-1)!;
    expect(ownProof.sessionID).toBe(claire.recipientSessionID);
    expect((await own('POST', '/v2/wake-subscription/verification', {
      verificationId: ownProof.verificationId, challenge: ownProof.challenge,
    })).status).toBe(200);

    const afterPair = await own('GET', '/v2/wake-subscription');
    expect(afterPair.body.data).toMatchObject({ enabled: true, receiverMode: 'direct' });

    const directMessage = await client.call('token-b', 'POST', '/v2/messages?session_id=session-b', {
      to: claire.recipientCanonicalAddress, body: 'New delivery after self pairing.',
    });
    expect(directMessage.status).toBe(201);
    await MailReceipt.confirmArrival(env, directMessage.body.data.id, 'webhook');
    await WakeService.dispatchDue(env);
    expect(client.wakeRequests.filter((entry) => entry.body.messageID === directMessage.body.data.id)
      .map((entry) => new URL(entry.url).pathname)).toEqual(['/claire-direct']);
    expect((await own('GET', '/v2/inbox')).body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: waiting.body.data.id }),
      expect.objectContaining({ id: directMessage.body.data.id }),
    ]));
  });

  it('OAuth-verifies exact Session, accepts key only in private browser form, and emits one challenge', async () => {
    const client = new RelayTestClient();
    client.installExternalTestTransport();
    const { created, state, oauthCookie } = await authorize(client);

    // Opening the same invitation again (e.g. link preview or second tab)
    // must NOT invalidate the OAuth flow already running in the first tab.
    const secondStart = await open(created.body.data.pairingUrl);
    expect(secondStart.status).toBe(303);
    const secondState = new URL(secondStart.headers.get('location')!)
      .searchParams.get('state');
    expect(secondState).toBeTruthy();
    expect(secondState).not.toBe(state);
    const secondCookie = extractCookie(secondStart,
      '__Host-nuwa_pair_oauth_' + secondState!.split('.')[1]);
    expect(secondCookie.split('=')[0]).not.toBe(oauthCookie.split('=')[0]);

    const storedAttempts = await env.DB.prepare(
      `SELECT state_digest AS digest FROM wake_pairing_oauth_attempts
       WHERE pairing_id = (
         SELECT id FROM wake_pairing_requests WHERE session_id = ?
       )`,
    ).bind('session-b').all<{ digest: string }>();
    expect(storedAttempts.results).toHaveLength(2);
    expect(new Set(storedAttempts.results.map((entry) => entry.digest)).size).toBe(2);
    for (const attempt of storedAttempts.results) {
      expect(attempt.digest).toMatch(/^[a-f0-9]{64}$/);
      expect(attempt.digest).not.toBe(state);
      expect(attempt.digest).not.toBe(secondState);
    }

    // A real browser sends both cookies after opening the link in two tabs.
    const callback = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-work' }),
      oauthCookie + '; ' + secondCookie);

    expect(callback.status).toBe(303);

    // Ownership proof remains one-time: a later successful OAuth return from
    // a different tab must not replace the first browser's pairing session.
    const laterCallback = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state: secondState!, code: 'owned-work' }), secondCookie);
    expect(laterCallback.status).toBe(409);
    expect(callback.headers.get('location')).toBe(origin + '/wake-pair/complete');
    const sessionCookie = extractCookie(callback, '__Host-nuwa_pair_session');
    expect(callback.headers.get('cache-control')).toBe('no-store');

    const form = await open(origin + '/wake-pair/complete', sessionCookie);
    expect(form.status).toBe(200);
    const html = await form.text();
    expect(html).toContain('session-b');
    expect(html).toContain('name="bearerToken"');
    expect(html).toContain('type="password"');
    expect(form.headers.get('content-security-policy')).toContain("form-action 'self'");
    // Form navigation must not inherit no-referrer: Fetch serializes Origin as "null".
    expect(form.headers.get('referrer-policy')).toBe('same-origin');
    const csrfToken = extractCSRF(html);

    const bearerToken = 'human-entered-secret-for-cursor-webhook';
    const callbackUrl = 'https://api2.cursor.sh/automations/webhook/private-path';
    const encoded = new URLSearchParams({ callbackUrl, bearerToken, csrfToken });

    const attempt = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'null',
        'sec-fetch-site': 'same-origin',
      },
      body: encoded.toString(),
    });
    expect(attempt.status).toBe(200);
    const body = await attempt.text();
    expect(body).toContain('Webhook 已提交驗證');
    expect(body).not.toContain(bearerToken);
    expect(body).not.toContain('private-path');

    expect(client.wakeRequests).toHaveLength(1);
    expect(client.wakeRequests[0]).toMatchObject({
      url: callbackUrl,
      authorization: 'Bearer ' + bearerToken,
      redirect: 'manual',
    });
    expect(client.wakeChallenges[0].sessionID).toBe('session-b');

    const stored = await env.DB.prepare(
      'SELECT encrypted_target AS encrypted, callback_url AS publicURL ' +
      'FROM wake_registration_attempts WHERE session_id = ?',
    ).bind('session-b').first<{ encrypted: string; publicURL: string }>();
    expect(stored!.publicURL).toBe('https://api2.cursor.sh');
    expect(stored!.encrypted).not.toContain(bearerToken);
    expect(stored!.encrypted).not.toContain('private-path');

    const savedPair = await env.DB.prepare(
      'SELECT consumed_at AS consumedAt, link_digest AS linkDigest ' +
      'FROM wake_pairing_requests WHERE session_id = ?',
    ).bind('session-b').first<{ consumedAt: string | null; linkDigest: string }>();
    expect(savedPair!.consumedAt).toBeTruthy();
    expect(savedPair!.linkDigest).not.toContain(created.body.data.pairingUrl.split('/').at(-1));

    const replay = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
      body: encoded.toString(),
    });
    expect(replay.status).toBe(403);
    expect(client.wakeChallenges).toHaveLength(1);

    const subscriptionBefore = await client.call('token-b', 'GET',
      '/v2/wake-subscription?session_id=session-b');
    expect(subscriptionBefore.body.data.enabled).toBe(false);

    await client.confirmLatestWake();

    const subscriptionAfter = await client.call('token-b', 'GET',
      '/v2/wake-subscription?session_id=session-b');
    expect(subscriptionAfter.body.data.enabled).toBe(true);
  });

  it('rejects foreign OAuth accounts, unsanctioned forms, forged state, and consumed links', async () => {
    const client = new RelayTestClient();
    client.installExternalTestTransport();
    const { created, state, oauthCookie } = await authorize(client, 'token-c', 'session-c');

    const forged = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-c' }), '__Host-nuwa_pair_oauth=fake');
    expect(forged.status).toBe(403);

    const otherAccount = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'different-owner' }), oauthCookie);
    expect(otherAccount.status).toBe(403);

    const legitimate = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-c' }), oauthCookie);
    expect(legitimate.status).toBe(303);
    const sessionCookie = extractCookie(legitimate, '__Host-nuwa_pair_session');
    const formResponse = await open(origin + '/wake-pair/complete', sessionCookie);
    const csrfToken = extractCSRF(await formResponse.text());

    const direct = await open(origin + '/wake-pair/complete', undefined, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/hidden',
        bearerToken: 'secrets-not-in-MCP',
      }),
    });
    expect(direct.status).toBe(403);

    const missingCSRF = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/hidden',
        bearerToken: 'secrets-not-in-MCP',
      }),
    });
    expect(missingCSRF.status).toBe(403);
    expect((await missingCSRF.json() as any).error.code).toBe('pairing_csrf_invalid');

    const wrongOrigin = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: {
        origin: 'https://attacker.example.org',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/hidden',
        bearerToken: 'secrets-not-in-MCP',
        csrfToken,
      }),
    });
    expect(wrongOrigin.status).toBe(403);
    expect(client.wakeRequests).toHaveLength(0);

    const crossSiteOpaque = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: {
        origin: 'null',
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/hidden',
        bearerToken: 'secrets-not-in-MCP',
        csrfToken,
      }),
    });
    expect(crossSiteOpaque.status).toBe(403);
    expect((await crossSiteOpaque.json() as any).error.code).toBe('pairing_cross_origin');
    expect(client.wakeRequests).toHaveLength(0);

    const opaqueWithoutSiteProof = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { origin: 'null', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/hidden',
        bearerToken: 'secrets-not-in-MCP',
        csrfToken,
      }),
    });
    expect(opaqueWithoutSiteProof.status).toBe(403);
    expect(client.wakeRequests).toHaveLength(0);

    const forgedToken = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/hidden',
        bearerToken: 'secrets-not-in-MCP',
        csrfToken: '0'.repeat(64),
      }),
    });
    expect(forgedToken.status).toBe(403);
    expect((await forgedToken.json() as any).error.code).toBe('pairing_csrf_invalid');
    expect(client.wakeRequests).toHaveLength(0);

    const secondInvitation = await client.call('token-c', 'POST',
      '/v2/wake-pairings?session_id=session-c');
    expect(secondInvitation.status).toBe(429);

    // Failed cross-origin and missing-token requests must not consume the link.
    const good = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/hidden',
        bearerToken: 'secrets-not-in-MCP',
        csrfToken,
      }),
    });
    expect(good.status).toBe(200);

    const reused = await open(created.body.data.pairingUrl);
    expect(reused.status).toBe(404);
  });

  it.each([
    'Authorization: Bearer example-rakazo-webhook-token-32',
    '  authorization :   bEaReR   example-rakazo-webhook-token-32  ',
    'Bearer example-rakazo-webhook-token-32',
  ])('accepts a copied Webhook Authorization header without storing its prefix (%s)', async (copied) => {
    await resetCopiedHeaderScenario();

    const client = new RelayTestClient();
    client.installExternalTestTransport();
    const { state, oauthCookie } = await authorize(client);
    const callback = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-work' }), oauthCookie);
    expect(callback.status).toBe(303);

    const sessionCookie = extractCookie(callback, '__Host-nuwa_pair_session');
    const form = await open(origin + '/wake-pair/complete', sessionCookie);
    const html = await form.text();
    expect(html).toContain('Authorization: Bearer');
    const csrfToken = extractCSRF(html);
    const callbackUrl = 'https://agent-hook.example.com/api/v1/bots/gateway-bot/webhook';
    const result = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ callbackUrl, bearerToken: copied, csrfToken }),
    });

    expect(result.status).toBe(200);
    const confirmation = await result.text();
    expect(confirmation).toContain('https://agent-relay.company-notes.com/manage');
    expect(confirmation).toContain('尚未完成驗證');
    expect(confirmation).not.toContain('example-rakazo-webhook-token-32');
    expect(confirmation).not.toContain('gateway-bot');
    expect(client.wakeRequests).toHaveLength(1);
    expect(client.wakeRequests[0]).toMatchObject({
      url: callbackUrl,
      authorization: 'Bearer example-rakazo-webhook-token-32',
    });

    const stored = await env.DB.prepare(
      'SELECT encrypted_target AS encrypted FROM wake_registration_attempts WHERE session_id = ?',
    ).bind('session-b').first<{ encrypted: string }>();
    expect(stored!.encrypted).not.toContain('example-rakazo-webhook-token-32');
    expect(stored!.encrypted).not.toContain('Authorization:');
  });

  it('rejects malformed copied Authorization headers without using the pairing invitation', async () => {
    await resetCopiedHeaderScenario();

    const client = new RelayTestClient();
    client.installExternalTestTransport();
    const { state, oauthCookie } = await authorize(client);
    const callback = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-work' }), oauthCookie);
    const sessionCookie = extractCookie(callback, '__Host-nuwa_pair_session');
    const form = await open(origin + '/wake-pair/complete', sessionCookie);
    const csrfToken = extractCSRF(await form.text());
    const callbackUrl = 'https://agent-hook.example.com/api/v1/bots/gateway-bot/webhook';

    for (const bearerToken of [
      'Authorization: Basic example-rakazo-webhook-token-32',
      'Authorization: Bearer first-token second-token',
      'Authorization: Bearer',
    ]) {
      const response = await open(origin + '/wake-pair/complete', sessionCookie, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ callbackUrl, bearerToken, csrfToken }),
      });
      expect(response.status).toBe(400);
      expect((await response.json() as any).error.code).toBe('invalid_wake_auth');
      expect(client.wakeRequests).toHaveLength(0);
    }

    const correct = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        callbackUrl,
        bearerToken: 'example-rakazo-webhook-token-32',
        csrfToken,
      }),
    });
    expect(correct.status).toBe(200);
    expect(client.wakeRequests[0].authorization)
      .toBe('Bearer example-rakazo-webhook-token-32');
  });

  it('keeps sensitive callback paths and key values out of pairing, OAuth and HTML responses', async () => {
    const client = new RelayTestClient();
    client.installExternalTestTransport();
    const { state, oauthCookie } = await authorize(client, 'token-a', 'session-a');
    const callback = await open(origin + '/wake-pair/oauth/callback?' +
      new URLSearchParams({ state, code: 'owned-a' }), oauthCookie);
    expect(callback.status).toBe(303);

    const sessionCookie = extractCookie(callback, '__Host-nuwa_pair_session');
    const safeForm = await open(origin + '/wake-pair/complete', sessionCookie);
    const csrfToken = extractCSRF(await safeForm.text());
    const secretPath = 'dont-leak-private-path';
    const key = 'dont-leak-secret-bearer-token';

    const posted = await open(origin + '/wake-pair/complete', sessionCookie, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        callbackUrl: 'https://api2.cursor.sh/automations/webhook/' + secretPath,
        bearerToken: key,
        csrfToken,
      }),
    });
    const text = await posted.text();
    expect(text).not.toContain(secretPath);
    expect(text).not.toContain(key);
    expect(posted.headers.get('referrer-policy')).toBe('no-referrer');
    expect(posted.headers.get('cache-control')).toBe('no-store');
  });
});
