// The Worker caches discovery per issuer across browser and MCP requests.
export const issuer = 'https://id.example.test/realms/acme';
export const discovery = {
  issuer,
  authorization_endpoint: `${issuer}/auth`,
  token_endpoint: `${issuer}/token`,
  end_session_endpoint: `${issuer}/logout`,
  jwks_uri: `${issuer}/keys`,
  introspection_endpoint: `${issuer}/introspect`,
};
