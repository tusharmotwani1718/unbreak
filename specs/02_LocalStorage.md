## Storing Data locally

Storing data locally is one of the most of the most important features for this app to ensure:
- app works seamlessly in offline mode
- changes are durable in any network conditions


We will be using indexedDB to mark any answer changes first locally and then sync to server as per the network conditions.


We will be having two main objects in indexedDB to store answers locally and sync them to the server:
1. answers: this would contain the current answer of each question, used to display the answers in the browser
2. events: any answer change event would go here, would be marked as pending by default and confirmed once the server syncs the change and sends acknowledgement back to the client.

Other objects store in indexed DB:

- attempts: attempt storing examId, server start time, deadline, current section, key: attemptId
- sections: to store prefetched sections, key: sectionId
- media: to store prefetched media (images), key: mediaId + version (low/high)

-> the media should be indexed by sectionID to fetch the media of a particular section quickkly and the events should be indexed by the status to get the "pending" events quickly for sending them to the server for sync.


## Cache for serving files while offline

If the student presses refresh in offline mode, the page should still be load. That's why on first page load from network we store them in cache, storing HTML, CSS, JS and fonts locally simulate the page working complete fine while in offline mode.

In the offline mode, the "pending" answer changes events keep accumulating in the "events" object of indexedDB and are sent to sync once network is back and working.



### The service Worker

Like Toxiproxy, the Service worker also is a middleman between the browser and the server, but it sits inside the browser instead, programmed and is used to decide whether the files are fetched from Cache or the server, depending on the network. If the network is offline, the code files need to be fetched from the cache and from the network, otherwise.

> We use service worker to decide whether fetch pages (HTML, CSS and JS) and fonts from network or serve from cache.

Pings, answer sync requests should not be cached. Cached Pings measure nothing and cached answers syncs are a lie.



## Idempotent Sync Requests

The reqest to sync answer change events to the server should be idempotent. Any lost confirmation to the client can retrigger sending the same events twice, making the requests idempotent ensure that the events are synced only once. The idempotency key should be sent with request header.


## Submitting the answer:
Submitting is just one more event: type submit, with the next number (say #91), plus a final checkpoint hash.

- On the device: once the submit event is saved, the attempt is sealed: no more answer changes are allowed, even offline.
- On the server: submission is accepted only once confirmedUpTo reaches the submit event's number, meaning every answer before it has arrived. Then grading happens.
- Submitting offline: the submit event waits in the outbox like any other, and is sent during Recovery. Since it's an event with a number, it's idempotent: submitting twice can't create two submissions.

