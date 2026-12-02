"""Barone–Adesi–Whaley approximation for premium-paid futures options (zero carry)."""

from math import erfc, exp, expm1, isfinite, log, sqrt


def _normal(x):
    return 0.5 * erfc(-x / sqrt(2))


def price(future, strike, time, volatility, side, rate):
    """Price an American call or put with positive time, volatility and rate."""
    sign = 1 if side == 'C' else -1
    variance = volatility * volatility
    deviation = sqrt(variance * time)
    discount = exp(-rate * time)
    # Work in strike units. The futures carry term is zero.
    q = (1 + sign * sqrt(1 + 8 * rate / (-expm1(-rate * time) * variance))) / 2

    def european(f, log_f):
        d1 = log_f / deviation + deviation / 2
        delta = discount * sign * _normal(sign * d1)
        return f * delta - discount * sign * _normal(sign * (d1 - deviation)), delta

    def boundary(distance):
        log_f = sign * distance
        f = exp(log_f)
        value, delta = european(f, log_f)
        premium = (sign - delta) * f / q
        return sign * (f - 1) - value - premium, premium

    low, high = 0.0, 1.0
    while boundary(high)[0] < 0:
        high *= 2
    for _ in range(32):
        middle = (low + high) / 2
        if boundary(middle)[0] < 0:
            low = middle
        else:
            high = middle
    f = future / strike
    log_f = log(f)
    if sign * log_f >= high:
        return sign * (future - strike)
    return strike * (european(f, log_f)[0] + boundary(high)[1] * exp(q * (log_f - sign * high)))


def implied(option, future, strike, time, side, rate=0.015):
    if side not in ('C', 'P') or not all(x is not None and isfinite(x) and x > 0 for x in (option, future, strike, time, rate)):
        return None
    exercise = future - strike if side == 'C' else strike - future
    if option <= exercise or option >= (future if side == 'C' else strike):
        return None
    low, high = 0.00001, 5.0
    if not price(future, strike, time, low, side, rate) < option < price(future, strike, time, high, side, rate):
        return None
    for _ in range(26):
        middle = (low + high) / 2
        if price(future, strike, time, middle, side, rate) > option:
            high = middle
        else:
            low = middle
    return round((low + high) / 2, 6)
