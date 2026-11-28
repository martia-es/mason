import ipaddress

from fastapi import Request


def client_address(request: Request, trusted_hops: int) -> str:
    """The caller's address. Behind `trusted_hops` reverse proxies, read X-Forwarded-For.

    Each trusted proxy appends the address it saw, so the real client is the entry `trusted_hops`
    from the right. Anything further left is client-supplied and cannot be trusted. With 0 hops
    the header is ignored entirely, so it cannot be used to dodge rate limits or forge the audit.
    """
    peer = request.client.host if request.client else "unknown"
    if trusted_hops <= 0:
        return peer
    parts = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    if len(parts) < trusted_hops:
        return peer  # fewer hops than configured: the header is not from our proxies
    candidate = parts[-trusted_hops]
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return peer
