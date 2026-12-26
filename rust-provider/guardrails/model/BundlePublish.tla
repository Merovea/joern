---- MODULE BundlePublish ----
EXTENDS Naturals, TLC

Clients == {"c1", "c2"}
States == {"absent", "staging", "published", "failed"}
Events == {"begin", "stage", "publish", "fail", "cleanup"}
Rejected == {<<"publish", "absent">>, <<"stage", "published">>}

VARIABLES state, staged, destination, turn
vars == <<state, staged, destination, turn>>

Init ==
    /\ state = "absent"
    /\ staged = FALSE
    /\ destination = FALSE
    /\ turn = "free"

Acquire(c) ==
    /\ c \in Clients
    /\ turn = "free"
    /\ turn' = c
    /\ UNCHANGED <<state, staged, destination>>

Release(c) ==
    /\ c \in Clients
    /\ turn = c
    /\ turn' = "free"
    /\ UNCHANGED <<state, staged, destination>>

T0 ==
    /\ state = "absent"
    /\ state' = "staging"
    /\ staged' = TRUE
    /\ destination' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T1 ==
    /\ state = "failed"
    /\ state' = "staging"
    /\ staged' = TRUE
    /\ destination' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T2 ==
    /\ state = "published"
    /\ state' = "staging"
    /\ staged' = TRUE
    /\ destination' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T3 ==
    /\ state = "staging"
    /\ state' = "staging"
    /\ staged' = TRUE
    /\ destination' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T4 ==
    /\ state = "staging"
    /\ state' = "published"
    /\ staged' = FALSE
    /\ destination' = TRUE
    /\ turn /= "free"
    /\ UNCHANGED turn

T5 ==
    /\ state = "published"
    /\ state' = "published"
    /\ staged' = FALSE
    /\ destination' = TRUE
    /\ turn /= "free"
    /\ UNCHANGED turn

T6 ==
    /\ state = "staging"
    /\ state' = "failed"
    /\ staged' = FALSE
    /\ destination' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T7 ==
    /\ state = "staging"
    /\ state' = "failed"
    /\ staged' = FALSE
    /\ destination' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T8 ==
    /\ state = "failed"
    /\ state' = "absent"
    /\ staged' = FALSE
    /\ destination' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

Next ==
    \/ (\E c \in Clients: Acquire(c))
    \/ (\E c \in Clients: Release(c))
    \/ T0
    \/ T1
    \/ T2
    \/ T3
    \/ T4
    \/ T5
    \/ T6
    \/ T7
    \/ T8

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ state \in States
    /\ staged \in BOOLEAN
    /\ destination \in BOOLEAN
    /\ turn \in ({"free"} \cup Clients)

AbsentNoStaging == (state = "absent") => (staged = FALSE)
StagingUnpublished == (state = "staging") => (staged = TRUE)
PublishedComplete == (state = "published") => (staged = FALSE)
FailedCleaned == (state = "failed") => (staged = FALSE)
NoPublishedWithoutStaging == (state = "published") => (destination = TRUE)
ClosedStaging == (staged = FALSE) => (state /= "staging")

====
