package audit

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

// Entry captures an immutable, append-only domain audit event.
type Entry struct {
	OrganizationID uuid.UUID
	ActorUserID    uuid.NullUUID
	ActorRole      string
	EntityType     string
	EntityID       uuid.UUID
	Action         string
	Before         any
	After          any
	Note           string
	IPAddress      string
}

// Record persists an audit log row using the provided Queries handle (pass q.WithTx(tx)
// so domain mutations and audit logs commit atomically in the same SQL transaction).
func Record(ctx context.Context, q *sqlc.Queries, e Entry) error {
	var beforeBytes []byte
	if e.Before != nil {
		b, err := json.Marshal(e.Before)
		if err != nil {
			return fmt.Errorf("marshal audit before_state: %w", err)
		}
		beforeBytes = b
	}

	var afterBytes []byte
	if e.After != nil {
		b, err := json.Marshal(e.After)
		if err != nil {
			return fmt.Errorf("marshal audit after_state: %w", err)
		}
		afterBytes = b
	}

	var notePtr *string
	if e.Note != "" {
		n := e.Note
		notePtr = &n
	}
	var ipPtr *string
	if e.IPAddress != "" {
		ip := e.IPAddress
		ipPtr = &ip
	}

	_, err := q.InsertAuditLog(ctx, sqlc.InsertAuditLogParams{
		OrganizationID: e.OrganizationID,
		ActorUserID:    e.ActorUserID,
		ActorRole:      e.ActorRole,
		EntityType:     e.EntityType,
		EntityID:       e.EntityID,
		Action:         e.Action,
		BeforeState:    beforeBytes,
		AfterState:     afterBytes,
		Note:           notePtr,
		IpAddress:      ipPtr,
	})
	if err != nil {
		return fmt.Errorf("insert audit log: %w", err)
	}
	return nil
}
