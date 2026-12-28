import JoernGuardrails.Basic
import JoernGuardrails.Schema
import JoernGuardrails.Snapshot
import JoernGuardrails.Serialization

open JoernGuardrails

example : (graphSchema : GraphSchema) -> checkSchema graphSchema = true <-> SchemaInvariant graphSchema :=
  JoernGuardrails.Schema.checkSchema_iff

example : (graphSchema : GraphSchema) -> (snapshot : Snapshot) -> checkSnapshot graphSchema snapshot = true <-> SnapshotWellFormed graphSchema snapshot :=
  JoernGuardrails.Snapshot.checkSnapshot_iff

example : (graphRecord : GraphRecord) -> GraphRecordCanonical graphRecord -> decodeGraph (encodeGraph graphRecord) = some graphRecord :=
  JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph

example : (normalization : Normalization) -> (graphRecord : GraphRecord) -> GraphEndpointClosed graphRecord -> Exists (fun projectedGraph : ProjectedGraph => projectGraph normalization graphRecord = some projectedGraph /\ projectedGraph.nodeCount = graphRecord.nodes.length /\ projectedGraph.edgeCount = graphRecord.edges.length /\ projectedGraph.labelCounts = labelCounts graphRecord /\ projectedGraph.edges.all (fun edge => decide (Membership.mem projectedGraph.nodePayloads edge.srcPayload) && decide (Membership.mem projectedGraph.nodePayloads edge.dstPayload)) = true) :=
  JoernGuardrails.Serialization.projection_preserves_endpoints

#print axioms JoernGuardrails.Schema.checkSchema_iff
#print axioms JoernGuardrails.Snapshot.checkSnapshot_iff
#print axioms JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph
#print axioms JoernGuardrails.Serialization.projection_preserves_endpoints
