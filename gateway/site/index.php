<?php
// Appbuilder Personal cloud gateway: the one entry point. See docs/plan/personal-gateway-spec.md.
declare(strict_types=1);
define('GW', 1);
require __DIR__ . '/app/bootstrap.php';
gw_serve(getenv('APPBUILDER_GATEWAY_CONFIG') ?: __DIR__ . '/config.php');
