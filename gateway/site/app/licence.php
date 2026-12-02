<?php
/**
 * Licence answers as the licence service signs them (server/core/licence/answer.ts):
 *   { alg: 'ed25519', keyId, payload: base64 of the JSON, signature: base64 }, Ed25519 over the payload bytes;
 *   keyId = the first 16 hex characters of SHA-256 over the public key's SPKI DER.
 * The gateway trusts only the keys in its settings and never changes a licence: it reads what the service signed.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

/** the trusted keys by key id: [id => raw 32-byte key] */
function gw_trusted_keys(array $config): array
{
    $out = [];
    foreach ($config['licence_public_keys'] as $pem) {
        if (!is_string($pem) || !preg_match('/-----BEGIN PUBLIC KEY-----(.+?)-----END PUBLIC KEY-----/s', $pem, $m)) continue;
        $der = base64_decode(preg_replace('/\s+/', '', $m[1]), true);
        // SPKI of an Ed25519 key: a fixed 12-byte head (algorithm 1.3.101.112) and the 32-byte key
        if ($der === false || strlen($der) !== 44 || substr($der, 0, 12) !== hex2bin('302a300506032b6570032100')) continue;
        $out[substr(hash('sha256', $der), 0, 16)] = substr($der, 12);
    }
    // the licence service on this host signs with its own key: the gateway trusts that one too
    $own = gl_key($config);
    if ($own !== null) $out[$own->keyId] = $own->public;
    return $out;
}

/** the nonce a device puts into the licence check whose answer it hands to the gateway: it names the device key */
function gw_binding_nonce(string $publicKeyB64u): string
{
    return gw_b64u(hash('sha256', "appbuilder-gateway-device\n" . $publicKeyB64u, true));
}

function gw_iso_ms($v): ?int
{
    if (!is_string($v) || !preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/', $v)) return null;
    $d = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s', substr($v, 0, 19), new DateTimeZone('UTC'));
    if (!$d) return null;
    $frac = strlen($v) > 20 ? (int) str_pad(substr($v, 20, -1), 3, '0') : 0;
    return $d->getTimestamp() * 1000 + $frac;
}

/**
 * A licence answer handed in by the device with this key: signed by the licence service, made for this device key,
 * fresh, and (unless $anyStatus) for an active licence of a plan that includes the cloud. Returns what the gateway
 * keeps of it.
 */
function gw_check_answer(array $config, $answer, string $deviceKeyB64u, int $now, bool $anyStatus, bool $platform = false): array
{
    $refuse = fn (string $why) => new GwError(403, 'licence_refused', 'The licence answer was not accepted (' . $why . ').');
    if (!is_array($answer) || ($answer['alg'] ?? null) !== 'ed25519' || !is_string($answer['keyId'] ?? null) || !is_string($answer['payload'] ?? null) || !is_string($answer['signature'] ?? null)) throw $refuse('not an answer');
    if (strlen($answer['payload']) > 16384 || strlen($answer['signature']) > 200) throw $refuse('not an answer');
    $key = gw_trusted_keys($config)[$answer['keyId']] ?? null;
    if ($key === null) throw $refuse('not signed by the licence service');
    $bytes = base64_decode($answer['payload'], true);
    $signature = base64_decode($answer['signature'], true);
    if ($bytes === false || $signature === false || strlen($signature) !== SODIUM_CRYPTO_SIGN_BYTES || !sodium_crypto_sign_verify_detached($signature, $bytes, $key)) throw $refuse('not signed by the licence service');
    $p = json_decode($bytes, true, 8);
    if (!is_array($p) || ($p['v'] ?? null) !== 1) throw $refuse('not an answer');
    $issued = gw_iso_ms($p['issuedAt'] ?? null);
    $until = gw_iso_ms($p['validUntil'] ?? null);
    if (!is_string($p['licenceId'] ?? null) || !preg_match('/^lic_[a-z0-9]{8,32}$/', $p['licenceId']) || !is_string($p['installId'] ?? null) || !preg_match('/^ins_[a-z0-9]{8,40}$/', $p['installId'])
        || !is_string($p['status'] ?? null) || !preg_match('/^[a-z]{1,20}$/', $p['status']) || $issued === null || $until === null) throw $refuse('not an answer');
    if (!is_string($p['nonce'] ?? null) || !hash_equals(gw_binding_nonce($deviceKeyB64u), $p['nonce'])) throw $refuse('made for another device');
    if ($issued > $now + GW_TIME_WINDOW_MS || $issued < $now - GW_ANSWER_MAX_AGE_MS) throw $refuse('too old');
    $plan = is_string($p['plan'] ?? null) && preg_match('/^[a-z0-9-]{1,40}$/', $p['plan']) ? $p['plan'] : null;
    if (!$anyStatus) {
        // "refused" by the licence service (unknown install key) never counts
        if ($p['status'] !== 'active') throw new GwError(403, 'licence_not_active', 'This licence cannot use the cloud features now.');
        if ($plan === null || !(isset($config['plans'][$plan]) || ($platform && pf_plan_allowed($config, $plan)))) throw new GwError(403, 'edition_required', 'The cloud features need the Hero or Super Hero edition.');
        if ($until <= $now) throw $refuse('too old');
    } elseif ($p['status'] === 'refused') {
        throw $refuse('the licence service refused the install');
    }
    return ['licenceId' => $p['licenceId'], 'installId' => $p['installId'], 'status' => $p['status'], 'plan' => $plan, 'issuedAtMs' => $issued, 'validUntilMs' => $until];
}
