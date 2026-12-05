## Pings and Metrics

Right now, the status of the network and mode decisions only come from the sync requests and behaviour of them or their responses. This does not allows continuous tracking of network in the period when there are no sync requests sent to server.

For network testing and prediction, we need ping requests made of this purpose.


These could be the sources for Network Prediction:

- Source 1: browser online/offline events: browser fires an offline event when the device loses a network connection, and online when it reconnects. but it stays online only if the device is connected to the router, even if the internet doesn’t works. so we can trust it for device going offline but not for online.

- Source 2: network Information API: navigator.connection object, browser shares its own estimates of network quality. We don't use these as main signals but for hint or cross-checks for our predictions, because it has some drawbacks for each estimate:
-> rtt: rounded to nearest 25ms, capped at 3000ms
-> downlink (estimated througput in Mbps): rounded, capped at 10Mbps
-> effectiveType (quality bucket: slow-2g, 2g, 3g, 4g): not exact network type, but computed on the RTT and downlink above.
-> saveData (user turned on data-saver): if true, never fetch high-res media


we use these signals for confidence of our prediction, like if the effectiveType moved from 4g to 3g and our pings report delay, we become more confident.


- Source 3: Active Ping Probes (Our main signal)
We send ping requests repeteadly at a time interval to the server to calculate how much is the network latency.

/ping endpoint should not do any processing at the server, as then the RTT would contain (2 * latency + server processing)

avoid caching of ping requests by the browser, server should send a no-store header. to be extra safe, we can add a unique number with each request, like pair of (client_id, timestamp)

Timeouts: dying network may hang the ping response for 30+ seconds, keep a max timeout for ping response.

first ping is slow: the client has to make DNS lookup, TCP handshake, connection this time adds up in the first ping which increases the RTT, so don’t consider the first ping or mark it as “setup-request“, from second ping the connection is “keep-alive”

Prefetches based on predictive network degradation can make ping responses wait: if we are downloading the lobby from server, or by predicting the possible network degradation in upcoming setting, if we prefetch the next content and media, the server sends them streaming. this may cause the ping response to wait in the queue until all these content blocks are delievered first through the route. this makes the RTT via ping inflated even when the network is good. So every ping RTT reading gets a flag, "downloading at the time: yes/no," and the predictor treats flagged readings with suspicion. Without this, the app would "predict degradation" every time it prefetches. 

A busy page delays the stopwatch. If the page's main thread is busy (say, rendering a big question with images), it notices the ping's response a bit late, and RTT looks inflated. We'll run the pinging in a Web Worker, a separate background thread that the UI can't block.


### How often to ping:

- good and stable: every ~5 seconds --> nothing happening, save bandwidth
- fair, or a worsening: every ~2 seconds --> watch more closely
- poor: every ~1-2 seconds --> latest details needed for prediction
- offline: retries with backoff (2s->4s->8->--->15s) --> pings will fail, test for recovery


### RTTs

Two RTTs we will use:

real/pure RTT: should not be affected by the server processing so it is calculated by the ping request which does zero server processng. This RTT tells about pure network quality

server RTT: this includes the time taken by the server to process the request.

server RTT = pure RTT + time taken by the server to process the request. --> approx

this happens on real requests like storing the answers to server (sync).

this is important because we need two signals: ping response time (network health), server response time (server health), we can make our decisions accordingly as per the condition: server is slow or network is slow.

- If Pings are fast and the real api requests are fast, everything is good.
- If Pings are fast and the real requests are slow, means we should backoff, batch more requests.
- If Pings and server both are slow, then network problem is there, flush the answers and prepare for offline.



- Source 4: Passive Timing with the Resource Timing API

Since, the browser automatically records detailed timing for every request the page makes, we can use these metrics for our network prediction

requestStart: when request leaves the browser
responseStart: when first response byte arrives to browser from server.
responseEnd: when last response byte arrives.

pureDownloadTime (wait is excluded already) = responseEnd - responseStart = time for the network to deliver the response from the server
throughput = size / (pureDownloadTime)

> We can use the PerformanceObserver which calls our code each time a request finishes.


- Source 5: Our own fetch wrapper (for downloads and failure)

refer to image:
!(./images/fetch_wrapper_source.png)

the network conditions can change mid download of the lobby, we should be able to adjust in mid download too.


> our ping probe tests are the main source, every other source/check is for support and confidence of the prediction.



## Predicting from metrics

Step 1. Clean the readings
some values should not be considered for calculating/forecasting the network health, these are:
- first ping RTT: includes DNS lookup, TCS handshake, TCP connection —> connection setup request
- readings taken while we are downloading, they inflate the ping RTTs. 


Stage 2: Smoothing the noise
not all the changes should report drastically to our system, we need a smoothing factor.
Basically to decide impact of each new value, and keeping the relevance of old value too.

// sort of like how much relevance you give to the last value while deciding the new value impact.
ex: new estimate: 30 % of new estimate + 70 % of old estimate

smoothed = α × new reading + (1 − α) × previous smoothed
α —> value from 0 to 1, which decides how much of new value counts

High α -- can lead to more noise entering for prediction
Low α -- can tell much about latest changes

We can use two different values of α: 
- high (α ~ 0.6) --> to notice latest changes
- low (α ~ 0.3) --> to decide normal RTT for this connection

for predictions, we should also take account into what is normal RTT for this connection, not just fixed values. Low α can help us with that.



Stage 3: Computing the warning signals: 
From the cleaned, smoothed valued, we need to compute the warning signals for network degrdation
Signal A: RTT slope
is RTT climibing and how fast?

last ~20 seconds of RTT, fit through a graph

slope=0, stable RTT; slope < 1, decreasing RTT, improving conditions; slope > 1, increasing RTT, network cond’s degradding.

if the dots are scattered randomly, it gets low confidence (it is noise), but a increasing RTT slope forming a clear upward line, gets more confidence for prediction.


Signal B: Jitter

smooth jitter —> calculate both current jitter and normal jiiter for this connection
jitter ratio —> current jitter / normal jitter for this connection
current jitter smoothed: calculated by the fast rate (recent changes) pings.
normal jitter for this connection smoothed: calculated ping difference and smoothed with slow rate for normal rate calculation.

A ratio of 1 means normal. A ratio of 5 means five times more erratic than usual. Remember from Step 1: jitter often rises first, before RTT itself climbs a lot.


Signal C: Failure Rates

Signal D: Smoothed and latest throughput details, a falling throughput supports other singals.

Signal E: background hints from Network API: effectiveType, browser estimatedRTT/jitter



## Estimating "time until bad"

Stage 4: estimate "time until bad"

threshold RTT = avg of (threshold RTT number, normal RTT for this connection) // or something similar to this, probably more percentage of connection's normal RTT.

Threshold RTT for bad network —> at this we consider a network bad
= ~ 400ms
time until bad = (threshold RTT - current RTT) / slope
current RTT —> smoothed RTT

Rules:

Slope is zero or negative → no estimate (not heading towards bad)
Estimate is beyond the horizon (say 60s) → not urgent, ignore
Estimate is within the horizon (≤ 15s) → strong warning


## Signals we get for prediction

<!-- risking each score -->
Time until bad --- more points the sooner it is
Jitter Ration --- more points for the higher ratio
Failure Rate --- any recent failures
Fast v/s slow RTT
throughput
Netwrork Info --- small extra points for prediction confidence


Turn these signals into a probability from 0 to 1 for network degradation prediction

### Scoring each signal
Each signal should be scored based on running the tests through different scenarios, which signal gives the most predictable degrade, should be scored high and one with producing mostly false predictabilities should be ranked low.

## Network Thresholds
Not decided yet

## The throughput calculation
The Challenge
we need the latest network data to get the throughput, like image file must be downloaded from the server very recently for us to trust the thorughput.

means we need latest throughput, stale throughput data can lead to wrong calcuation of budget.

like RTT, we can’t fetch the throguhput every second or two via pings, because for throughput we need to load a sample file from the server, consuming the bandwidth, unnecessary fetches especially during bad networks make the job worse.

so we need to calculate the validity throughput based on some factors. we load a test file from the server whenever we realise the last throughput calculated is stale and we need to calculate it again.

how can we get/measure the throughput:
- whenver any real download happens —> free to calculate
- browser’s hint —> network API estimate
- a test download from the server —> used rarely as it consumes bandwidth
- RTT as a check —> if RTT and jitter have gone bad since the last throughput, the last throughput is too optimistic.


### Storing metrices with age
Storing throughput like "2Mbps measured 30 seconds ago, while RTT was 45ms", gives much more info for next prediction than simply storing "throughput 2Mbps"

based on the age, decide:

- under ~10 seconds: trust
- under 10-60 seconds: trust but discount, more if RTT has lowered since
- Over ~60s or none: unknown, download a test file



## Network Changing Mid Download

Suppose a lobby is being downloaded and the prediction says network going offline in around next 12 seconds. The network conditions can change in mid download of a lobby, something that is at the start of the lobby download may not sustain the whole download.

Therefore, we should be adjusting the app by recalculations of the network metrices mid download of the lobby and adjust the app accordingly.

we don’t download all the planned content in one shot.
we download a few at once, check if the throughput + RTT changed and update our plan to download accordingly.



## Web Worker

The whole (pinging, cleaning, smoothing, calculations and scoring) runs in a web worker so the UI can't delay the ping responses.