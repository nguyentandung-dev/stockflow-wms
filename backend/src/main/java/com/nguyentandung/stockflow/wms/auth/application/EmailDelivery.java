package com.nguyentandung.stockflow.wms.auth.application;

import java.time.OffsetDateTime;

/** Enqueue within the caller's transaction. Delivery does not grant authentication. */
public interface EmailDelivery {
    void enqueue(long userId, String purpose, String recipient, String subject, String body, OffsetDateTime expires);
}
