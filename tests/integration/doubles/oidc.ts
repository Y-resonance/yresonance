import { generateKeyPair } from 'jose';

// REST and MCP share one issuer and the Worker's cached verification keys across test files.
let keys: ReturnType<typeof generateKeyPair> | undefined;
export function issuerKeys() {
  return (keys ??= generateKeyPair('RS256'));
}

export const issuer = 'https://id.example.test/realms/acme';
export const discovery = {
  issuer,
  authorization_endpoint: `${issuer}/auth`,
  token_endpoint: `${issuer}/token`,
  end_session_endpoint: `${issuer}/logout`,
  jwks_uri: `${issuer}/keys`,
  introspection_endpoint: `${issuer}/introspect`,
};
