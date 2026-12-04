# Overview

I am building an offline first edtech app "Unbreak" for a hackathon project. The main purpose of this app is to continue working in bad network conditions and offline mode too unlike other exam apps which require proper network connection to work.

The main flow of the app is to predict the possible network degradation in upcoming time (seconds) and then adjust itself as per those conditions to keep working flawless as the network degradation arrives.

In normal conditions, the web app keeps continue working normally. Every time, the client keeps sending ping requests to server and calculate Jitter, RTT, latency to predict if any network degradation is possible in upcoming seconds. The app only needs to act and adjust if the network degradation is possible in near future.

The app also works on complete offline mode seamlessly as we fetch the whole lobby of questions and sections in advance as the student arrives before time. This keeps the load on the server minimal at the exam time.

However, fetching sections in advance can lead to security issues as now the student can see the next sections and questions before time. Hence, we send these sections encrypted always, and release the decryption key at runtime only when the student reaches to that section.

This may be possible that the student arrives just in time at the exam platform, for this downloading the lobby in advance is not possible, we keep the sections releasing in runtime only, the edge cases are to be discussed and handled for this. The same can happen, if lobby is downloaded partially.


We need to take of the following network metrices for predicting a network degradation:

- latency
- RTT
- Jitter
- Bandwidth and Throughput --> needed for downloading lobby
- Our network thresholds (what marks a network bad)

We need different network measuring tools for these metrices to measure them regularly over the time period.


## Marking an answer locally first

We will be having two types of local storages to handle offline first network:

1. Indexed DB: to mark any answer changes by the student. The answer is written at indexed db first and then synced to server later, this ensures that even if the network fails mid request, we have the copy of the change locally.
Indexed DB is also used to store the sections in advanced and the client always fetches the questions from the indexed db, if available, and 
not from the server with a network call. This is the whole point of downloading lobby in advance.

2. Cache Storage: The web pages (HTML, CSS and JS) would be stored in cache. So if a student goes offline and tries to refresh the page, the pages are served from the cache as the network call will fail in such case.


## Downloading Media with lobby

As we download the sections and questions lobby in advance, we can also have images as media with some of the questions available, we have to handle them too.
The lobby downloads all the media in low res first, so that the minimal is available to us fastly for the offline first conditions. The client then can ask for media upgrades by the server as the student reaches the section and the network conditions are fine to allow upgrades.

Each exam has two versions of the media low-resolution and high resolution.


The server then has mainly a few jobs to perform in the runtime:
- syncing the answers in normal network conditions
- releasing the section decryption keys
- send the upgraded media to client

not sending the questions or sections in the runtime to all the students is the biggest win as it reduces the load over the server in a hot exam start time.



## Possible Network Modes

We have the following network modes for our app, the app is exactly on one mode at a time and makes transition to another mode depending on the predicted network conditions or sudden change in them.

the modes are:
- normal:- current n/w conditions good, no outage predicted.
- cautious:- good right now, with predicted outage next
- constrained:- into the n/w outage (slow but working)
- offline:- can’t reach the server
- recovery:- just came back from offline, can be to normal, constrained based on the thresholds we have set.

The app can go to offline from any mode, as network can be off at any point.

In normal state, we generally don't do anything different, no need to worry as no outage is predicted.

The cautious modes tells us: "predicted outage in X seconds". This is where we have to prefetch stuff from network and plan to adjust as per the predicted network metrices.

> depending on the network mode, the browser should see a status on the exam page in realtime. This status could come from the network prediction we make regularly on time intervals.

## Actions allowed in each network mode

Mainly these actions we will be performing in the whole app workflow, depending on the mode, whether we perform an action or not or the way how we perform it may change:

- downloading the lobby if student arrives beforetime
- prefetching next section, media
- writing answers locally and sending each change to server to sync
- sending pings for RTT and jitter calculation for network prediction
- serving the pages to render app
- sending checkpoint (fingerprint of the current answer sheet)


### Prefetching the next section

Suppose a student is at section A, the network is about to be degraded in next 16 seconds and the student will reach the section B in ~10 seconds, so prefetching the next section, along with its keys makes sense here.

Each mode either avoids performing an action or performs it differently from others:
-> Cautious Mode: network outage is predicted, calculate when student is about to reach next section (is the next section worth asking for?), frequent ping probes to get the latest network details.
-> Constrained: switch caching to device first, pause non critical traffic.
-> Offline: show the calm offline banner, start backoff probing.


While we are in a mode, what to do?:
refer to image:
!(./images/mode_actions.png)


ignore telemetry operations for now.



## Ping probes as our main source for metrices

To calculate the network latency over time, we send continuous pings to the server on /ping endpoint, the endpoint should not do any processing as we have to calculate pure RTT and network time, not server processing time.

We will have other network sources as well that contirbute to some states or confidence of any network prediction but the main source is ping probes.


### Thresholds for Network conditions

We will have some thresholds for RTT or latency, jitter, and other metrices that would decide in what mode our current network is in.

On good networks we send pings around ~5 seconds, on predictive fall, we need to send pings more often to watch closely: around ~2 seconds.
On a bad network, we still need more detail and faster so send pings around ~1-2 seconds.

On offline, we send pings with backoff (2s -> 4s -> 8s ---> 15s or 30s) just to know when network is back again, no purpose of prediction.


## Answer events synced to server

Everytime there is a change stored locally in indexedDB, we need to sync it to the server. We mainly have two object stores in indexedDB for this purpose:

1. answers: answer for each question.
2. events: answer events marked on changes.

"answers" store simply store the answer for each question to display them on the client or browser.

"events" store mainly has these answer changes events stored with proper info and sequence number, sequence number for events ensure that they are synced in order, just like version number, a request for sending answer change event to server for sync may hang and arrive later after other requests which were marked changed after that. The sequence number ensures that event with highest sequence number is latest.

The status of each answer event could be pending and completed, "pending" as it gets to the indexedDB store and "completed" as the server sends ackowledgement for receiving the event and syncing the answer.


### Multiple "pending" answer events can be there at a time --> One request at a time only

At a time, on the indexedDB "events", there could be multiple pending answer events. Only one request is sent at a time, the request could contain these events as batched to be sent to the server for sync.

The size of this batch could vary as per the network conditions or network mode.

Like if network conditions are good, the answer change event could be sent to the server immediately and the acknowledgement is also received almost immediately. So every request sends only one answer change event for sync.

But if the request is sent and network drops, it can take time for the confirmation to come back and in the meantime the student can mark more answers or change others, and the indexedDB "events" can have multiple answer change events. Hence, the next request for sync can have these events batched in a single request.

Offline mode, marks every answer in the queue only locally until network comes back. We will have a cap at the batch size of events that can be sent to the server in a single request.


### Attempts

An exam can be given by any student, each exam attempt should be stored in the database and the attempt id should be included in the event for answer change stored in indexed DB so the server can sync the answers accordingly.


### Exam Bundle and encryption

The problem this step solves: we want the whole exam on the student's device before it starts (the lobby), but the student must not be able to read it until each section opens. That needs encryption, and a controlled way to hand out keys.


## Timer and Integrity

Every exam has to maintain what was the time when the attempt was started and what is the exam deadline. The device shouldn't be trusted, the server should own the time and validation.


## Proof Building 

### Simulating the network conditions
To simulate the network conditions we would be using "ToxiProxy" which sits in between our client and the server and can degrade the network by adding "toxic". This is needed for testing and proof.

** The Network Tab and Examiner Dashboard **


## General App and Tech

The app should be like a basic edtech where the admin can come, create test, add questions and all. The student can register/login, start attempting the test.

Tech Stack:
Frontend: Next.Js, TypeScript, Shadcn
Database: Supabase, Supabase Auth for auth
Runtime: bun