<?php
// Appbuilder Personal cloud gateway: settings. Copy to config.php on the host and fill in. Never commit config.php.
return [
    // the address this gateway is reached at, exactly as the product has it (https, no trailing slash)
    'audience' => 'https://cloud.example.com',
    // MariaDB / MySQL: 'mysql:host=localhost;dbname=NAME;charset=utf8mb4'   (tests: 'sqlite:/path/to/file')
    'db_dsn' => 'mysql:host=localhost;dbname=CHANGE_ME;charset=utf8mb4',
    'db_user' => 'CHANGE_ME',
    'db_password' => 'CHANGE_ME',
    // public keys of the licence service (SPKI PEM, Ed25519). Answers signed by any other key are refused.
    'licence_public_keys' => [
        // "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n",
    ],
    // plans that may use the gateway, with their amounts
    'plans' => [
        'personal-hero' => ['cloudFlows' => 8],
        'personal-superhero' => ['cloudFlows' => 40],
    ],
    'max_phones' => 5,
    // requests a minute: per device, and per address for requests that were refused before a device was known
    'rate_device' => 240,
    'rate_address' => 60,
];
