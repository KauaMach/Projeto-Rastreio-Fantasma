def point_at(route, s):
    """Ponto (lat, lon) sobre o trajeto na distância s (m)."""
    s %= route.length
    for i in range(len(route.cum) - 1):
        if route.cum[i + 1] >= s:
            t = (s - route.cum[i]) / ((route.cum[i + 1] - route.cum[i]) or 1)
            (la, lo), (lb, lob) = route.path[i], route.path[i + 1]
            return la + t * (lb - la), lo + t * (lob - lo)
    return route.path[-1]
