<?php
// Appbuilder Personal cloud gateway: clean-up, run by the host's cron once a minute ("php cron.php"). Command line only.
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
define('GW', 1);
require __DIR__ . '/app/bootstrap.php';
$config = gw_config(getenv('APPBUILDER_GATEWAY_CONFIG') ?: __DIR__ . '/config.php');
$db = new GwDb($config);
echo json_encode(gw_cleanup($db, $config, gw_now()) + ['newsletter' => gwn_send_due($db, $config, gw_now()), 'reminders' => gwb_send_reminders($db, $config, gw_now())]) . "\n";
