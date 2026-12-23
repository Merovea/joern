---- MODULE WorkspaceLifecycle ----
EXTENDS Naturals, TLC

Clients == {"c1", "c2"}
States == {"absent", "closed", "open"}
Events == {"create", "open", "close", "delete"}
Rejected == {<<"open", "absent">>, <<"close", "absent">>}

VARIABLES state, active, turn
vars == <<state, active, turn>>

Init ==
    /\ state = "absent"
    /\ active = FALSE
    /\ turn = "free"

Acquire(c) ==
    /\ c \in Clients
    /\ turn = "free"
    /\ turn' = c
    /\ UNCHANGED <<state, active>>

Release(c) ==
    /\ c \in Clients
    /\ turn = c
    /\ turn' = "free"
    /\ UNCHANGED <<state, active>>

T0 ==
    /\ state = "absent"
    /\ state' = "closed"
    /\ active' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T1 ==
    /\ state = "closed"
    /\ state' = "closed"
    /\ active' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T2 ==
    /\ state = "open"
    /\ state' = "closed"
    /\ active' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T3 ==
    /\ state = "closed"
    /\ state' = "open"
    /\ active' = TRUE
    /\ turn /= "free"
    /\ UNCHANGED turn

T4 ==
    /\ state = "open"
    /\ state' = "open"
    /\ active' = TRUE
    /\ turn /= "free"
    /\ UNCHANGED turn

T5 ==
    /\ state = "open"
    /\ state' = "closed"
    /\ active' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T6 ==
    /\ state = "closed"
    /\ state' = "closed"
    /\ active' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T7 ==
    /\ state = "absent"
    /\ state' = "absent"
    /\ active' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T8 ==
    /\ state = "closed"
    /\ state' = "absent"
    /\ active' = FALSE
    /\ turn /= "free"
    /\ UNCHANGED turn

T9 ==
    /\ state = "open"
    /\ state' = "absent"
    /\ active' = FALSE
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
    \/ T9

Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ state \in States
    /\ active \in BOOLEAN
    /\ turn \in ({"free"} \cup Clients)

AbsentNoProject == (state = "absent") => (active = FALSE)
ClosedNoCpg == (state = "closed") => (active = FALSE)
OpenActiveCpg == (state = "open") => (active = TRUE)
NoActiveWithoutProject == (active = TRUE) => (state /= "absent")
ClosedImpliesInactive == (state = "closed") => (active = FALSE)

====
