from uuid import UUID

import jwt

from .errors import ApiError


def access_claims(authorization: str, *, secret: str, issuer: str) -> dict:
    scheme, _, token = authorization.partition(" ")
    try:
        if scheme.lower() != "bearer" or not token or not secret:
            raise ValueError
        claims = jwt.decode(
            token, secret, algorithms=["HS256"], audience="authenticated", issuer=issuer,
            options={"require": ["exp", "aud", "iss", "sub"]},
        )
        if claims.get("role") != "authenticated":
            raise ValueError
        claims["sub"] = str(UUID(claims["sub"]))
        return claims
    except (jwt.InvalidTokenError, ValueError, TypeError, OverflowError):
        raise ApiError(401, "UNAUTHORIZED", "다시 로그인해 주세요") from None
