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
    // the licence service on this host (app/licensing.php): its signing key and the keys that may give commands.
    // Both are written by scripts/licence/keygen.mjs on the owner's computer; leave them out to answer no licence checks.
    // 'licence_signing_seed' => '<32 bytes, base64: SECRET>',
    // 'admin_public_keys' => ['<base64url public key>'],
    // licence checks a minute: per address, and per install key
    'rate_licence_address' => 30,
    'rate_licence_key' => 10,
    // sign-up for the Free edition (app/signup.php): off until the owner opens it
    'signup' => false,
    'mail_from' => 'licences@example.com',
    'download_url' => 'https://example.com/download',
    'android_download_url' => '',   // the phone app's APK, shown on the sign-up page when set
    // founding places (app/places.php): the sign-up gives no new Free licence past cap_free; reservations stop at the caps
    'cap_free' => 300, 'cap_hero' => 200, 'cap_superhero' => 100,
    'reservations' => true,          // the reservation form of the Hero and Super Hero cards
    'sales_email' => '',             // the owner's address: told of every place held
    'support_email' => '',           // feedback and support requests go here (empty: to sales_email)
    'contact_rate_address' => 10,
    'kelviq_webhook_secret' => '',
    // Razorpay Standard Checkout (app/razorpay.php): /buy?edition=hero. Test keys (rzp_test_) sell only to razorpay_test_allow.
    'razorpay_key_id' => '',
    'razorpay_key_secret' => '',     // never leaves this server
    'razorpay_webhook_secret' => '', // optional: Razorpay > Webhooks, events order.paid and refund.processed
    'razorpay_test_allow' => [],     // e-mail addresses that may buy while the keys are test keys
    // WhatsApp Business (app/whatsapp.php): Pothipath as a Tech Provider; each user connects their own number with
    // Embedded Signup. Meta app "PA Studio Messaging" > App settings > Basic, and WhatsApp > Configuration (callback
    // https://<this host>/v1/wa/webhook, fields messages and account_update). Empty: the feature answers "not set up".
    'wa_app_id' => '',
    'wa_app_secret' => '',          // SECRET: never leaves this server; checks Meta's webhook signatures, exchanges signup codes
    'wa_verify_token' => '',        // SECRET: the word typed into Meta's webhook form (any long random text)
    'wa_config_id' => '',           // Facebook Login for Business > Configurations: the Embedded Signup configuration
    'wa_token_key' => '',           // SECRET: base64 of 32 random bytes; seals users' tokens here. Changing it means everyone reconnects
    // 'wa_dev_links' => ['<test WABA id>' => '<licence id>'],   // Meta's test number, connected by hand (developer only)
    // 'wa_keep_ms' => 1209600000,  // queued messages nobody collected are dropped after 14 days
    // 'razorpay_prices' => ['hero' => ['amount' => 2999, 'currency' => 'USD'], 'superhero' => ['amount' => 6999, 'currency' => 'USD']],   // Kelviq > Settings > Webhooks: the endpoint's signing secret (kq_whsec_...)    // feedback and support messages an hour from one network address
    'site_origin' => 'https://pastudio.pothipath.com', // the site that may read the counts
    'privacy_url' => '',
    'terms_url' => '',
    'signup_rate_address' => 5,
    'signup_rate_email' => 3,
    'signup_daily_limit' => 500,
    // plans that may use the gateway, with their amounts
    'plans' => [
        'personal-hero' => ['cloudFlows' => 8],
        'personal-superhero' => ['cloudFlows' => 40],
    ],
    'max_phones' => 5,
    // the platform (app/platform.php): accounts. The ticket secret signs the short tickets for repeated reads:
    // 32 random bytes, base64 (php -r "echo base64_encode(random_bytes(32));"). SECRET. Without it no ticket is given.
    // 'ticket_secret' => '<32 bytes, base64: SECRET>',
    // 'platform_plans' => ['personal-free', 'personal-hero', 'personal-superhero'],   // [] : no accounts
    // Circles, per plan: [circles a person may be in, circles a person may own, people in a circle the person owns]
    // 'share_plans' => ['personal-hero', 'personal-superhero'],   // plans that share assets into a Circle
    // 'listing_limits' => ['personal-free' => 1, 'personal-hero' => 10, 'personal-superhero' => 1000000],   // public listings
    // 'circle_limits' => ['personal-free' => [3, 0, 0], 'personal-hero' => [20, 3, 25], 'personal-superhero' => [1000000, 20, 100]],
    // requests a minute: per device, and per address for requests that were refused before a device was known
    'rate_device' => 240,
    'rate_address' => 60,
];
