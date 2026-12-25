// HTTP 封闭题的状态码和默认端口依据 https://www.rfc-editor.org/rfc/rfc9110.txt sections 4.2 and 15.
export const statuses = [
  ['OK', 200, '15.3.1'],
  ['Created', 201, '15.3.2'],
  ['Accepted', 202, '15.3.3'],
  ['No Content', 204, '15.3.5'],
  ['Partial Content', 206, '15.3.7'],
  ['Moved Permanently', 301, '15.4.2'],
  ['Found', 302, '15.4.3'],
  ['Not Modified', 304, '15.4.5'],
  ['Temporary Redirect', 307, '15.4.8'],
  ['Permanent Redirect', 308, '15.4.9'],
  ['Bad Request', 400, '15.5.1'],
  ['Unauthorized', 401, '15.5.2'],
  ['Forbidden', 403, '15.5.4'],
  ['Not Found', 404, '15.5.5'],
  ['Method Not Allowed', 405, '15.5.6'],
  ['Request Timeout', 408, '15.5.9'],
  ['Conflict', 409, '15.5.10'],
  ['Unsupported Media Type', 415, '15.5.16'],
  ['Internal Server Error', 500, '15.6.1'],
  ['Bad Gateway', 502, '15.6.3'],
  ['Service Unavailable', 503, '15.6.4'],
  ['Gateway Timeout', 504, '15.6.5'],
] as const;
export function httpFact(text: string) {
  const question = text
    .normalize('NFKC')
    .trim()
    .replace(/^(?:请问|请说出)[, ]*/, '')
    .replace(/[?。]$/, '')
    .trim();
  const port = question.match(
    /^(https?)\s*(?:协议)?的?\s*默认\s*(?:TCP\s*)?端口号?(?:是|为)?(?:多少|什么|几)$/i,
  );
  if (port)
    return port[1].toLowerCase() === 'https'
      ? { label: 'HTTPS 默认端口', value: 443, section: '4.2.2' }
      : { label: 'HTTP 默认端口', value: 80, section: '4.2.1' };
  const status = question.match(
    /^HTTP\s*中?\s*([A-Za-z ]{1,48}?)(?:对应)?的?\s*(?:HTTP\s*)?状态码(?:是|为)?(?:多少|什么|几)$/i,
  );
  if (!status) return;
  const entry = statuses.find(([name]) => name.toLowerCase() === status[1].trim().toLowerCase());
  if (entry) return { label: entry[0], value: entry[1], section: entry[2] };
}
