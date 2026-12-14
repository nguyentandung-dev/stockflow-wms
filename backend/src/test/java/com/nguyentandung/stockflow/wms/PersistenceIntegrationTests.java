package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.nguyentandung.stockflow.wms.catalog.domain.Product;
import com.nguyentandung.stockflow.wms.catalog.domain.Unit;
import com.nguyentandung.stockflow.wms.inventory.domain.StockBalance;
import com.nguyentandung.stockflow.wms.system.domain.AuditLog;
import com.nguyentandung.stockflow.wms.catalog.infrastructure.ProductRepository;
import com.nguyentandung.stockflow.wms.inventory.infrastructure.StockBalanceRepository;
import com.nguyentandung.stockflow.wms.system.infrastructure.AuditLogRepository;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.OptimisticLockException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest
@Import(TestcontainersConfiguration.class)
class PersistenceIntegrationTests {

    private static final String BALANCE_SQL = """
            INSERT INTO stock_balances
              (warehouse_id, location_id, product_id, batch_id, quantity_on_hand, quantity_reserved)
            VALUES (?, ?, ?, ?, ?, ?) RETURNING id
            """;

    private final JdbcTemplate jdbc;
    private final EntityManagerFactory entityManagers;
    private final ProductRepository products;
    private final StockBalanceRepository balances;
    private final AuditLogRepository auditLogs;
    private long baseUnit;
    private long plainProduct;
    private long trackedProduct;
    private long batch;
    private long warehouse;
    private long location;

    @Autowired
    PersistenceIntegrationTests(JdbcTemplate jdbc, EntityManagerFactory entityManagers,
            ProductRepository products, StockBalanceRepository balances, AuditLogRepository auditLogs) {
        this.jdbc = jdbc;
        this.entityManagers = entityManagers;
        this.products = products;
        this.balances = balances;
        this.auditLogs = auditLogs;
    }

    @BeforeEach
    void createInventoryDimensions() {
        baseUnit = id("INSERT INTO units (code, name) VALUES (?, 'Each') RETURNING id", code());
        plainProduct = product(false);
        trackedProduct = product(true);
        batch = id("INSERT INTO batches (product_id, batch_number) VALUES (?, 'LOT-1') RETURNING id", trackedProduct);
        warehouse = id("INSERT INTO warehouses (code, name) VALUES (?, 'Main') RETURNING id", code());
        location = id("INSERT INTO locations (warehouse_id, code, name) VALUES (?, 'A1', 'A1') RETURNING id", warehouse);
    }

    @Test
    void flywayRunsBeforeHibernateValidationAndCreatesAllTables() {
        assertThat(jdbc.queryForList("""
                SELECT table_name FROM information_schema.tables
                WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'flyway_schema_history'
                """, String.class)).containsExactlyInAnyOrder(
                    "users", "roles", "permissions", "user_roles",
                    "role_permissions", "refresh_tokens", "categories", "units",
                    "products", "unit_conversions", "product_barcodes", "suppliers",
                    "customers", "warehouses", "locations", "batches",
                    "stock_balances", "stock_movements", "purchase_orders", "purchase_order_items",
                    "goods_receipts", "goods_receipt_items", "sales_orders", "sales_order_items",
                    "goods_issues", "goods_issue_items", "stock_transfers", "stock_transfer_items",
                    "stock_adjustments", "stock_adjustment_items", "document_sequences", "audit_logs",
                    "attachments", "stock_reservations", "user_warehouse_access", "inventory_valuations",
                    "stock_posting_evidence", "inventory_valuation_currency", "stock_reservation_operations",
                    "goods_receipt_posting_operations", "goods_issue_posting_operations", "stock_transfer_posting_operations",
                    "stock_adjustment_posting_operations", "stocktaking_sessions", "stocktaking_coordinates",
                    "stocktaking_variance_reviews", "stocktaking_corrections", "stocktaking_closures", "user_preferences",
                    "account_email", "email_verification", "local_mail_capture", "email_request_budget",
                    "password_recovery", "recovery_budget_lock", "recovery_budget_event",
                    "mfa_enrollment", "mfa_pending_enrollment", "mfa_recovery_code", "mfa_login_challenge",
                    "mfa_budget_lock", "mfa_budget_event");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE success", Integer.class))
                .isEqualTo(46);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM flyway_schema_history WHERE success AND version IN ('1','2','3','4','5','6','7','8','9','10','11','12','13','14','15','16')",
                Integer.class)).isEqualTo(16);
        assertThat(entityManagers.getMetamodel().getEntities()).hasSize(33);
    }

    @Test
    void databaseRejectsDuplicateSkuAndInvalidForeignKey() {
        String sku = code();
        String sql = "INSERT INTO products (sku, name, base_unit_id) VALUES (?, 'Product', ?)";
        jdbc.update(sql, sku, baseUnit);
        rejects("23505", () -> jdbc.update(sql, sku, baseUnit));
        rejects("23503", () -> jdbc.update(sql, code(), -1L));
    }

    @Test
    void databaseRejectsNegativeAndExcessiveStock() {
        rejects("23514", () -> balance(warehouse, location, plainProduct, null, "-1", "0"));
        rejects("23514", () -> balance(warehouse, location, plainProduct, null, "2", "3"));
        rejects("23514", () -> balance(warehouse, location, plainProduct, null, "2", "-1"));
    }

    @Test
    void databaseRejectsDuplicateBatchedAndNonBatchedBalances() {
        balance(warehouse, location, plainProduct, null, "1", "0");
        balance(warehouse, location, trackedProduct, batch, "1", "0");
        rejects("23505", () -> balance(warehouse, location, plainProduct, null, "1", "0"));
        rejects("23505", () -> balance(warehouse, location, trackedProduct, batch, "1", "0"));
    }

    @Test
    void databaseRejectsMismatchedDimensionsAndMissingRequiredBatch() {
        long otherWarehouse = id("INSERT INTO warehouses (code, name) VALUES (?, 'Other') RETURNING id", code());
        rejects("23503", () -> balance(otherWarehouse, location, plainProduct, null, "1", "0"));
        rejects("23503", () -> balance(warehouse, location, product(true), batch, "1", "0"));
        rejects("23503", () -> balance(warehouse, location, trackedProduct, null, "1", "0"));
        rejects("23503", () -> balance(warehouse, location, plainProduct, batch, "1", "0"));
    }

    @Test
    void repositoriesRetainDecimalPrecisionAndHandleNullableBatch() {
        String sku = code();
        try (var entityManager = entityManagers.createEntityManager()) {
            Product product = new Product(sku, "Precision", entityManager.getReference(Unit.class, baseUnit));
            product.setCostPrice(new BigDecimal("12345678901234.123456"));
            products.saveAndFlush(product);
        }

        assertThat(products.findBySkuAndDeletedAtIsNull(sku).orElseThrow().getCostPrice())
                .isEqualTo(new BigDecimal("12345678901234.123456"));
        long id = balance(warehouse, location, plainProduct, null, "12345678901234.123456", "0.000001");
        StockBalance stock = balances.findByWarehouse_IdAndLocation_IdAndProduct_IdAndBatch_Id(
                warehouse, location, plainProduct, null).orElseThrow();
        assertThat(stock.getId()).isEqualTo(id);
        assertThat(stock.getAvailableQuantity()).isEqualTo(new BigDecimal("12345678901234.123455"));
    }

    @Test
    void optimisticLockingRejectsAStaleBalanceUpdate() {
        long id = balance(warehouse, location, plainProduct, null, "5", "0");
        try (var first = entityManagers.createEntityManager(); var second = entityManagers.createEntityManager()) {
            first.getTransaction().begin();
            second.getTransaction().begin();
            StockBalance winner = first.find(StockBalance.class, id);
            StockBalance stale = second.find(StockBalance.class, id);
            winner.setQuantityOnHand(new BigDecimal("6"));
            first.getTransaction().commit();
            stale.setQuantityOnHand(new BigDecimal("7"));
            assertThatThrownBy(second::flush).isInstanceOf(OptimisticLockException.class);
            second.getTransaction().rollback();
        }
        assertThat(balances.findById(id).orElseThrow().getQuantityOnHand()).isEqualByComparingTo("6");
    }

    @Test
    void movementSignHistoryAndIdempotencyAreEnforced() {
        long actor = id("INSERT INTO users (username, password_hash) VALUES (?, 'test-hash') RETURNING id", code());
        String insert = """
                INSERT INTO stock_movements (movement_type, product_id, warehouse_id, location_id, quantity,
                    unit_cost, ref_type, ref_id, ref_line_id, posting_key, created_by)
                VALUES ('RECEIPT', ?, ?, ?, ?, 1, 'GOODS_RECEIPT', ?, 1, ?, ?) RETURNING id
                """;
        long reference = plainProduct;
        rejects("23514", () -> id(insert, plainProduct, warehouse, location, -1, reference, code(), actor));
        String key = code();
        long movement = id(insert, plainProduct, warehouse, location, 1, reference, key, actor);
        rejects("23505", () -> id(insert, plainProduct, warehouse, location, 1, reference, code(), actor));
        rejects("23505", () -> id(insert, plainProduct, warehouse, location, 1, reference + 1, key, actor));
        rejects("55000", () -> jdbc.update("UPDATE stock_movements SET quantity = 2 WHERE id = ?", movement));
        rejects("55000", () -> jdbc.update("DELETE FROM stock_movements WHERE id = ?", movement));
    }

    @Test
    void completedOrdersAndTheirItemsAreImmutable() {
        long supplier = id("INSERT INTO suppliers (code, name) VALUES (?, 'Supplier') RETURNING id", code());
        long order = id("INSERT INTO purchase_orders (code, supplier_id) VALUES (?, ?) RETURNING id", code(), supplier);
        long item = id("""
                INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity, unit_cost)
                VALUES (?, ?, 2, 1) RETURNING id
                """, order, plainProduct);
        String transition = "UPDATE purchase_orders SET status = ? WHERE id = ?";
        rejects("23514", () -> jdbc.update(transition, "COMPLETED", order));
        jdbc.update(transition, "PENDING_APPROVAL", order);
        jdbc.update(transition, "CONFIRMED", order);
        jdbc.update(transition, "COMPLETED", order);
        rejects("55000", () -> jdbc.update(transition, "CANCELLED", order));
        rejects("55000", () -> jdbc.update("UPDATE purchase_order_items SET quantity = 3 WHERE id = ?", item));
    }

    @Test
    void documentNumbersUseAtomicCounter() throws Exception {
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> id("SELECT next_document_number('GOODS_RECEIPT', 2042)"));
            var second = executor.submit(() -> id("SELECT next_document_number('GOODS_RECEIPT', 2042)"));
            assertThat(new Long[] {first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)})
                    .containsExactlyInAnyOrder(1L, 2L);
        }
        assertThat(id("SELECT next_document_number('GOODS_RECEIPT', 2043)")).isEqualTo(1);
    }

    @Test
    void auditJsonRoundTripsAndCannotBeAltered() {
        var changes = JsonNodeFactory.instance.objectNode().put("status", "COMPLETED");
        var entry = new AuditLog(null, "COMPLETE", "GOODS_RECEIPT", "123", null, changes);
        try (var entityManager = entityManagers.createEntityManager()) {
            entityManager.getTransaction().begin();
            entityManager.persist(entry);
            entityManager.getTransaction().commit();
        }
        assertThat(auditLogs.findById(entry.getId()).orElseThrow().getAfterValues()).isEqualTo(changes);
        rejects("55000", () -> jdbc.update("UPDATE audit_logs SET action = 'changed' WHERE id = ?", entry.getId()));
        rejects("55000", () -> jdbc.update("DELETE FROM audit_logs WHERE id = ?", entry.getId()));
        rejects("55000", () -> jdbc.execute("TRUNCATE audit_logs"));
        assertThat(auditLogs.findById(entry.getId()).orElseThrow().getAction()).isEqualTo("COMPLETE");
    }

    @Test
    void seededRegistryAndEveryDefaultGrantMatchTheDocumentedMatrix() throws Exception {
        var roles = List.of("ADMIN", "WAREHOUSE_MANAGER", "STOREKEEPER", "WAREHOUSE_STAFF", "ACCOUNTANT", "VIEWER");
        var permissions = new HashSet<String>();
        var grants = new ArrayList<String>();
        for (String line : Files.readAllLines(Path.of("docs", "AUTHORIZATION_MATRIX.md"))) {
            if (!line.startsWith("| `")) {
                continue;
            }
            var cells = line.split("\\|", -1);
            if (cells.length != roles.size() + 3) {
                continue;
            }
            String permission = cells[1].strip().replace("`", "");
            assertThat(permissions.add(permission)).isTrue();
            for (int i = 0; i < roles.size(); i++) {
                if ("✓".equals(cells[i + 2].strip())) {
                    grants.add(roles.get(i) + ":" + permission);
                }
            }
        }
        assertThat(permissions).hasSize(76);
        assertThat(jdbc.queryForList("select code from permissions", String.class)).containsExactlyInAnyOrderElementsOf(permissions);
        assertThat(jdbc.queryForList("select code from roles", String.class)).containsExactlyInAnyOrderElementsOf(roles);
        assertThat(jdbc.queryForList("""
                select r.code || ':' || p.code from role_permissions rp
                join roles r on r.id=rp.role_id join permissions p on p.id=rp.permission_id
                """, String.class)).containsExactlyInAnyOrderElementsOf(grants);
    }

    @Test
    void expiryTrackedProductsRequireAnExpiryDateOnBatches() {
        long product = id("""
                INSERT INTO products (sku, name, base_unit_id, track_batch, track_expiry)
                VALUES (?, 'Expiry tracked', ?, true, true) RETURNING id
                """, code(), baseUnit);
        rejects("23514", () -> jdbc.update(
                "INSERT INTO batches (product_id, batch_number) VALUES (?, 'MISSING')", product));
        rejects("23514", () -> jdbc.update("""
                INSERT INTO batches (product_id, batch_number, manufactured_on, expires_on)
                VALUES (?, 'REVERSED', DATE '2026-12-01', DATE '2026-11-01')
                """, product));
        assertThat(jdbc.update("""
                INSERT INTO batches (product_id, batch_number, expires_on)
                VALUES (?, 'VALID', DATE '2026-12-01')
                """, product)).isEqualTo(1);
    }

    private long product(boolean tracked) {
        return id("INSERT INTO products (sku, name, base_unit_id, track_batch) VALUES (?, 'Item', ?, ?) RETURNING id",
                code(), baseUnit, tracked);
    }

    private long balance(long warehouseId, long locationId, long productId, Long batchId, String onHand, String reserved) {
        return id(BALANCE_SQL, warehouseId, locationId, productId, batchId, new BigDecimal(onHand), new BigDecimal(reserved));
    }

    private long id(String sql, Object... parameters) {
        return jdbc.queryForObject(sql, Long.class, parameters);
    }

    private static String code() {
        return UUID.randomUUID().toString();
    }

    private static void rejects(String sqlState, Runnable operation) {
        assertThatThrownBy(operation::run).isInstanceOf(DataAccessException.class)
                .rootCause().isInstanceOfSatisfying(SQLException.class,
                        error -> assertThat(error.getSQLState()).isEqualTo(sqlState));
    }
}
