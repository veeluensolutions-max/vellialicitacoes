/**
 * VELLIA LICITAÇÕES — TESTES AUTOMATIZADOS DE PRESENÇA ONLINE EM TEMPO REAL
 * Valida detecção de usuários online/offline via Broadcast, Realtime Presence (state/diff),
 * múltiplas abas/sessões, logout explícito e expiração por TTL.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  UserPresenceService,
  PRESENCE_HEARTBEAT_EVENT,
  PRESENCE_LEAVE_EVENT
} from '../src/services/userPresenceService.js';

test('Presença Online: usuário atual inicia online e colegas entram via broadcast heartbeat', () => {
  let clock = 1_700_000_000_000;
  const svc = new UserPresenceService({ ttlMs: 45_000, nowFn: () => clock });

  svc.start({
    id: 'usr-san',
    name: 'San Nascimento',
    login: 'san@adm.com',
    role: 'ADMIN',
    roleLabel: 'Administrador Total'
  });

  assert.equal(svc.isUserOnline('usr-san'), true);
  assert.equal(svc.isUserOnline('usr-ana'), false);

  // Colega Ana envia heartbeat
  svc.handleBroadcastMessage(PRESENCE_HEARTBEAT_EVENT, {
    userId: 'usr-ana',
    sessionId: 'sess-ana-1',
    name: 'Ana Carolina',
    login: 'carol@vellia.com',
    role: 'ANALISTA',
    roleLabel: 'Analista de Licitações'
  });

  assert.equal(svc.isUserOnline('usr-ana'), true);
  const snap = svc.getSnapshot();
  assert.equal(snap.onlineCount, 2);
  assert.equal(snap.onlineUsers[0].userId, 'usr-san'); // Usuário atual sempre primeiro
  assert.equal(snap.onlineUsers[1].userId, 'usr-ana');

  svc.stop();
});

test('Presença Online: suporta presence_state, presence_diff (joins/leaves) e múltiplas sessões', () => {
  let clock = 1_700_000_000_000;
  const svc = new UserPresenceService({ ttlMs: 45_000, nowFn: () => clock });

  svc.start({ id: 'usr-san', name: 'San Nascimento', login: 'san@adm.com' });

  svc.applyPresenceState({
    'usr-wagner': {
      metas: [
        { userId: 'usr-wagner', sessionId: 'tab-1', name: 'Wagner Eustaquio', role: 'ADMIN' },
        { userId: 'usr-wagner', sessionId: 'tab-2', name: 'Wagner Eustaquio', role: 'ADMIN' }
      ]
    }
  });

  assert.equal(svc.isUserOnline('usr-wagner'), true);

  // Fechar apenas 1 das 2 abas mantém Wagner online
  svc.applyPresenceDiff({
    joins: {},
    leaves: {
      'usr-wagner': {
        metas: [{ userId: 'usr-wagner', sessionId: 'tab-1' }]
      }
    }
  });
  assert.equal(svc.isUserOnline('usr-wagner'), true);

  // Fechar a 2ª aba marca Wagner como offline imediatamente
  svc.applyPresenceDiff({
    joins: {},
    leaves: {
      'usr-wagner': {
        metas: [{ userId: 'usr-wagner', sessionId: 'tab-2' }]
      }
    }
  });
  assert.equal(svc.isUserOnline('usr-wagner'), false);

  svc.stop();
});

test('Presença Online: expira colegas inativos após TTL e trata leave explícito sem afetar usuário atual', () => {
  let clock = 1_700_000_000_000;
  const svc = new UserPresenceService({ ttlMs: 30_000, nowFn: () => clock });

  svc.start({ id: 'usr-san', name: 'San Nascimento', login: 'san@adm.com' });

  svc.handleBroadcastMessage(PRESENCE_HEARTBEAT_EVENT, {
    userId: 'usr-ana',
    sessionId: 'sess-ana',
    name: 'Ana Carolina'
  });
  svc.handleBroadcastMessage(PRESENCE_HEARTBEAT_EVENT, {
    userId: 'usr-wagner',
    sessionId: 'sess-wagner',
    name: 'Wagner Eustaquio'
  });

  assert.equal(svc.getSnapshot().onlineCount, 3);

  // Wagner faz logout explícito
  svc.handleBroadcastMessage(PRESENCE_LEAVE_EVENT, {
    userId: 'usr-wagner',
    sessionId: 'sess-wagner'
  });
  assert.equal(svc.isUserOnline('usr-wagner'), false);
  assert.equal(svc.isUserOnline('usr-ana'), true);

  // Avança relógio além do TTL de 30s -> Ana expira, San (própria sessão ativa) permanece online
  clock += 35_000;
  svc.pruneExpiredUsers();

  assert.equal(svc.isUserOnline('usr-ana'), false);
  assert.equal(svc.isUserOnline('usr-san'), true);
  assert.ok(svc.getLastSeen('usr-ana'));

  svc.stop();
});
