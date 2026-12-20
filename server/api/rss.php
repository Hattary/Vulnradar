<?php
declare(strict_types=1);

const MAX_REDIRECTS = 5;
const MAX_FEED_BYTES = 5242880;

function respond(int $status, string $body, string $contentType = 'text/plain; charset=utf-8'): never
{
    http_response_code($status);
    header('Content-Type: ' . $contentType);
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store');
    echo $body;
    exit;
}

function publicIpv4ForHost(string $host): ?string
{
    if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        return filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) ? $host : null;
    }
    if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)
        || preg_match('/(^|\.)(localhost|local|internal|test|invalid)$/i', $host)) return null;

    $addresses = gethostbynamel($host);
    if (!is_array($addresses) || $addresses === []) return null;
    foreach ($addresses as $address) {
        if (!filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return null;
    }
    return $addresses[0];
}

function validatePublicHttpsUrl(string $url): array
{
    $parts = parse_url($url);
    if (!is_array($parts) || strtolower($parts['scheme'] ?? '') !== 'https'
        || empty($parts['host']) || isset($parts['user']) || isset($parts['pass'])
        || (isset($parts['port']) && (int)$parts['port'] !== 443)) {
        throw new RuntimeException('Feed URL must use HTTPS on the public web, without credentials or a custom port.');
    }
    $host = strtolower(rtrim($parts['host'], '.'));
    $ip = publicIpv4ForHost($host);
    if ($ip === null) throw new RuntimeException('Feed host must resolve to a public IPv4 address. Local, private and reserved addresses are blocked.');
    return [$host, $ip];
}

function resolveRedirect(string $base, string $location): string
{
    if (preg_match('/^[a-z][a-z0-9+.-]*:/i', $location)) return $location;
    $parts = parse_url($base);
    if (!is_array($parts) || empty($parts['host'])) throw new RuntimeException('Invalid redirect URL.');
    $origin = 'https://' . $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '');
    if (str_starts_with($location, '//')) return 'https:' . $location;
    if (str_starts_with($location, '?')) return $origin . ($parts['path'] ?? '/') . $location;
    if (str_starts_with($location, '#')) return $origin . ($parts['path'] ?? '/') . (isset($parts['query']) ? '?' . $parts['query'] : '') . $location;
    if (str_starts_with($location, '/')) return $origin . $location;
    $path = $parts['path'] ?? '/';
    $directory = substr($path, 0, strrpos($path, '/') === false ? 0 : strrpos($path, '/') + 1);
    return $origin . $directory . $location;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    header('Allow: GET');
    respond(405, 'Method not allowed');
}
if (!function_exists('curl_init')) respond(500, 'PHP cURL extension is required');

$feedUrl = $_GET['url'] ?? '';
if (!is_string($feedUrl) || $feedUrl === '' || strlen($feedUrl) > 2048) respond(400, 'A valid feed URL is required');

$currentUrl = $feedUrl;
$body = false;
$status = 0;
$contentType = '';
for ($redirect = 0; $redirect <= MAX_REDIRECTS; $redirect++) {
    try { [$host, $ip] = validatePublicHttpsUrl($currentUrl); }
    catch (Throwable $error) { respond(403, $error->getMessage()); }

    $location = null;
    $curl = curl_init($currentUrl);
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_RESOLVE => [$host . ':443:' . $ip],
        CURLOPT_USERAGENT => 'VulnRadar/2.1 (+RSS reader)',
        CURLOPT_HTTPHEADER => ['Accept: application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8'],
        CURLOPT_MAXFILESIZE => MAX_FEED_BYTES,
        CURLOPT_HEADERFUNCTION => static function ($handle, string $header) use (&$location): int {
            if (stripos($header, 'Location:') === 0) $location = trim(substr($header, 9));
            return strlen($header);
        },
    ]);
    $body = curl_exec($curl);
    $curlError = curl_error($curl);
    $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $contentType = (string)curl_getinfo($curl, CURLINFO_CONTENT_TYPE);
    curl_close($curl);

    if ($body === false) respond(502, 'Unable to fetch feed: ' . ($curlError ?: 'network error'));
    if (strlen($body) > MAX_FEED_BYTES) respond(413, 'Feed response exceeds the 5 MB size limit');
    if (in_array($status, [301, 302, 303, 307, 308], true) && $location !== null) {
        if ($redirect === MAX_REDIRECTS) respond(502, 'Feed exceeded the maximum number of redirects');
        $currentUrl = resolveRedirect($currentUrl, $location);
        continue;
    }
    break;
}

if ($status < 200 || $status >= 300) respond(502, 'Upstream feed returned HTTP ' . $status);
header('Content-Type: ' . ($contentType !== '' ? $contentType : 'application/xml; charset=utf-8'));
header('Cache-Control: public, max-age=300');
header('X-Content-Type-Options: nosniff');
echo $body;
