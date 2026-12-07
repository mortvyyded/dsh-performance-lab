# 04 — Reading an `ab` report

`ab` puts two arms side by side. It is easy to read one number out of it and be wrong, so
here is the order that works.

## 1. Check that the arms are comparable

`ab` reports the model, effort and preset of each side and how many sessions each has.
Two sessions against two sessions is a story, not a result. Unequal arms (`n=5` vs `n=2`)
mean the medians are not on the same footing.

## 2. Read the spread before the median

A median of 80 seconds over samples from 40 to 300 is "somewhere between 40 and 300".
The report prints the range for this reason.

## 3. Look for the quality row

If `--quality` was not supplied, the report says so. A 17 % speed-up with a 1.5-point
drop on a 12-point rubric is a trade, not a win, and the report should not be quoted
without it.

## 4. Check the call count, not only the time

Faster with fewer round trips is a mechanism. Faster with the same number of round trips
is often cache warmth or a shorter answer.

## 5. Check `excludedSpans` and `unattributedMs`

One excluded 700-second span can make an arm look better than it was; a large
unattributed remainder means the difference you are looking at may come from a client that
stalled, not from the change.

## The sentence to aim for

"On four sessions per arm, interleaved, median task time 127.1 s native vs 105.4 s
container, container 1.5 rubric points worse; two sessions per arm, so preliminary."
Everything shorter than that is likely to mislead.

Licence: CC BY 4.0 — see [LICENSE-docs](../LICENSE-docs).
