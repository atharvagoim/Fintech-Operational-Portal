import { issueToken } from '../../src/auth.js';
import { FIXTURE } from './fixtures.js';

/** Signs a real JWT for a fixture user, exactly the way login() does - for
    tests that want a valid token without going through the HTTP login route. */
export function tokenFor(employee) {
  return issueToken(employee);
}

export const managementToken = () => tokenFor(FIXTURE.management);
export const rm1Token = () => tokenFor(FIXTURE.rm1);
export const rm2Token = () => tokenFor(FIXTURE.rm2);

export function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}
