package events

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
	"github.com/google/uuid"
)

const exchangeName = "uitgo.events"

// EventBus provides publish/subscribe over RabbitMQ
type EventBus struct {
	url        string
	conn       *amqp.Connection
	ch         *amqp.Channel
}

// NewEventBus creates a new RabbitMQ event bus
func NewEventBus(url string) *EventBus {
	return &EventBus{url: url}
}

// Connect establishes connection with retry logic
func (eb *EventBus) Connect() error {
	for retries := 10; retries > 0; retries-- {
		conn, err := amqp.Dial(eb.url)
		if err != nil {
			log.Printf("[EventBus] Connection failed, retries left: %d", retries)
			time.Sleep(3 * time.Second)
			continue
		}

		ch, err := conn.Channel()
		if err != nil {
			conn.Close()
			continue
		}

		if err := ch.ExchangeDeclare(exchangeName, "topic", true, false, false, false, nil); err != nil {
			ch.Close()
			conn.Close()
			continue
		}

		eb.conn = conn
		eb.ch = ch

		conn.NotifyClose(make(chan *amqp.Error))
		log.Println("[EventBus] Connected to RabbitMQ ✓")
		return nil
	}

	return fmt.Errorf("[EventBus] failed to connect after 10 retries")
}

// Close disconnects from RabbitMQ
func (eb *EventBus) Close() {
	if eb.ch != nil {
		eb.ch.Close()
	}
	if eb.conn != nil {
		eb.conn.Close()
	}
}

// Publish sends an event to the exchange
func (eb *EventBus) Publish(exchange, routingKey string, payload map[string]interface{}) error {
	event := map[string]interface{}{
		"id":        uuid.New().String(),
		"type":      routingKey,
		"timestamp": time.Now().UTC().Format(time.RFC3339),
		"payload":   payload,
	}

	body, err := json.Marshal(event)
	if err != nil {
		return fmt.Errorf("marshal event: %w", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	return eb.ch.PublishWithContext(ctx, exchange, routingKey, false, false, amqp.Publishing{
		ContentType:  "application/json",
		DeliveryMode: amqp.Persistent,
		MessageId:    event["id"].(string),
		Body:         body,
	})
}

// Subscribe sets up a consumer on a queue bound to a routing key
func (eb *EventBus) Subscribe(queue, routingKey string, handler func(body []byte) error) error {
	if _, err := eb.ch.QueueDeclare(queue, true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare queue: %w", err)
	}

	if err := eb.ch.QueueBind(queue, routingKey, exchangeName, false, nil); err != nil {
		return fmt.Errorf("bind queue: %w", err)
	}

	if err := eb.ch.Qos(1, 0, false); err != nil {
		return fmt.Errorf("set qos: %w", err)
	}

	msgs, err := eb.ch.Consume(queue, "", false, false, false, false, nil)
	if err != nil {
		return fmt.Errorf("consume: %w", err)
	}

	go func() {
		for msg := range msgs {
			if err := handler(msg.Body); err != nil {
				log.Printf("[EventBus] Handler error for %s: %v", routingKey, err)
				msg.Nack(false, false)
			} else {
				msg.Ack(false)
			}
		}
	}()

	log.Printf("[EventBus] Subscribed: queue=%s, key=%s", queue, routingKey)
	return nil
}
