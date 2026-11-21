<?php
/**
 * The gateway's own small database: MariaDB or MySQL on the host, SQLite in tests. The same statements run on all
 * three, so nothing here uses a feature only one of them has. The tables are made on first use (a host reached only
 * by FTP has no other moment for it).
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

final class GwDb
{
    public PDO $pdo;
    private bool $mysql;
    private bool $installed = false;

    public function __construct(array $config)
    {
        $this->pdo = new PDO($config['db_dsn'], $config['db_user'], $config['db_password'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $this->mysql = $this->pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
        if (!$this->mysql) {
            $this->pdo->exec('PRAGMA busy_timeout = 5000');
            $this->pdo->exec('PRAGMA secure_delete = ON'); // deleted rows are overwritten in the file (tests look for leftovers)
        }
    }

    /** the tables. Ids and nonces are compared exactly (binary collation): "aB" and "ab" are two nonces. */
    public static function schema(bool $mysql): array
    {
        $end = $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin' : '';
        return [
            'CREATE TABLE IF NOT EXISTS gw_licences (licence_id VARCHAR(40) NOT NULL PRIMARY KEY, plan VARCHAR(40) NOT NULL, status VARCHAR(20) NOT NULL, install_id VARCHAR(48) NOT NULL, issued_at BIGINT NOT NULL, valid_until BIGINT NOT NULL, created_at BIGINT NOT NULL, last_seen BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS gw_devices (device_id VARCHAR(40) NOT NULL PRIMARY KEY, licence_id VARCHAR(40) NOT NULL, kind VARCHAR(10) NOT NULL, name VARCHAR(80) NOT NULL, public_key VARCHAR(43) NOT NULL, created_at BIGINT NOT NULL, last_seen BIGINT NOT NULL)' . $end,
            'CREATE INDEX gw_devices_licence ON gw_devices (licence_id)',
            'CREATE TABLE IF NOT EXISTS gw_nonces (device_id VARCHAR(40) NOT NULL, nonce VARCHAR(64) NOT NULL, seen_at BIGINT NOT NULL, PRIMARY KEY (device_id, nonce))' . $end,
            'CREATE INDEX gw_nonces_seen ON gw_nonces (seen_at)',
            'CREATE TABLE IF NOT EXISTS gw_rate (bucket VARCHAR(90) NOT NULL PRIMARY KEY, window_start BIGINT NOT NULL, hits INT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS gw_log (id VARCHAR(24) NOT NULL PRIMARY KEY, at BIGINT NOT NULL, licence_id VARCHAR(40) NULL, device_id VARCHAR(40) NULL, method VARCHAR(8) NOT NULL, path VARCHAR(120) NOT NULL, status INT NOT NULL, bytes_in INT NOT NULL, bytes_out INT NOT NULL, code VARCHAR(40) NOT NULL)' . $end,
            'CREATE INDEX gw_log_at ON gw_log (at)',
            'CREATE INDEX gw_log_licence ON gw_log (licence_id)',
        ];
    }

    private function install(): void
    {
        foreach (self::schema($this->mysql) as $sql) {
            try {
                $this->pdo->exec($sql);
            } catch (PDOException $e) {
                // an index that is already there (another request made the tables at the same moment)
                if (stripos($sql, 'CREATE INDEX') !== 0) throw $e;
            }
        }
        $this->installed = true;
    }

    private static function tableMissing(PDOException $e): bool
    {
        return (string) $e->getCode() === '42S02' || stripos($e->getMessage(), 'no such table') !== false;
    }

    public function isDuplicate(PDOException $e): bool
    {
        return (string) $e->getCode() === '23000';
    }

    public function run(string $sql, array $params = []): PDOStatement
    {
        try {
            $st = $this->pdo->prepare($sql);
            $st->execute($params);
            return $st;
        } catch (PDOException $e) {
            if ($this->installed || !self::tableMissing($e) || $this->pdo->inTransaction()) throw $e;
            $this->install();
            $st = $this->pdo->prepare($sql);
            $st->execute($params);
            return $st;
        }
    }

    public function one(string $sql, array $params = []): ?array
    {
        $row = $this->run($sql, $params)->fetch();
        return $row === false ? null : $row;
    }

    public function all(string $sql, array $params = []): array
    {
        return $this->run($sql, $params)->fetchAll();
    }

    /** all of it or none of it */
    public function transaction(callable $work)
    {
        $this->pdo->beginTransaction();
        try {
            $out = $work();
            $this->pdo->commit();
            return $out;
        } catch (Throwable $e) {
            if ($this->pdo->inTransaction()) $this->pdo->rollBack();
            throw $e;
        }
    }
}
