export const PASSWORD_RESET_TOKEN_TYPE = 'password_reset';

export interface JwtPayload {
  sub: string;
  email: string;
  type?: typeof PASSWORD_RESET_TOKEN_TYPE;
  /** User.tokenVersion when issued; a mismatch revokes the token. */
  tv?: number;
}

/** Tokens issued before `tv` existed count as version 0. */
export const tokenVersionMatches = (
  payload: Pick<JwtPayload, 'tv'>,
  current: number | undefined,
) => (payload.tv ?? 0) === (current ?? 0);
