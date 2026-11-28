"""Destination policy for the test proxy (SSRF protection).

Default: only public addresses. `allowed` networks (configured by the operator) can open private
or loopback ranges, which is how internal APIs are reached. Link-local and cloud-metadata
addresses are blocked even if someone allows a range that contains them.
"""

import ipaddress
import socket
from collections.abc import Sequence

from catalog.application.errors import DestinationBlocked

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address
IPNetwork = ipaddress.IPv4Network | ipaddress.IPv6Network

ALWAYS_BLOCKED: tuple[IPNetwork, ...] = tuple(
    ipaddress.ip_network(n)
    for n in (
        "169.254.0.0/16",  # link-local, includes AWS/GCP/Azure metadata 169.254.169.254
        "fe80::/10",
        "fd00:ec2::/32",  # AWS IPv6 metadata
        "100.100.100.200/32",  # Alibaba Cloud metadata
        "0.0.0.0/8",
        "224.0.0.0/4",  # multicast
        "ff00::/8",
        "240.0.0.0/4",
        "::/128",
    )
)


def parse_networks(value: str) -> list[IPNetwork]:
    """Comma-separated CIDRs/IPs, e.g. '10.0.0.0/8,127.0.0.1'. Raises ValueError if malformed."""
    return [ipaddress.ip_network(p.strip(), strict=False) for p in value.split(",") if p.strip()]


def _normalize(ip: IPAddress) -> IPAddress:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped
    return ip


def check_ip(ip: IPAddress, allowed: Sequence[IPNetwork]) -> str | None:
    """Reason why `ip` must not be contacted, or None if it is fine."""
    ip = _normalize(ip)
    if any(ip.version == n.version and ip in n for n in ALWAYS_BLOCKED):
        return "link-local, metadata or reserved address"
    if any(ip.version == n.version and ip in n for n in allowed):
        return None
    if ip.is_global:
        return None
    return "private, loopback or otherwise non-public address (not in the allowed networks)"


def resolve_and_check(host: str, port: int, allowed: Sequence[IPNetwork]) -> str:
    """Resolve once, require EVERY address to be acceptable, return the one to connect to.

    The caller must connect to the returned IP (not to the hostname again), otherwise a
    DNS answer that changes between check and use (rebinding) would bypass the policy.
    """
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as e:
        raise DestinationBlocked(f"Cannot resolve host '{host}'") from e
    addresses = [ipaddress.ip_address(str(info[4][0]).split("%")[0]) for info in infos]
    if not addresses:
        raise DestinationBlocked(f"Cannot resolve host '{host}'")
    for ip in addresses:
        reason = check_ip(ip, allowed)
        if reason:
            raise DestinationBlocked(f"Destination not allowed: {reason}")
    ordered = sorted(addresses, key=lambda a: a.version)  # prefer IPv4
    return str(_normalize(ordered[0]))
