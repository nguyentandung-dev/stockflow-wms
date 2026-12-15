# StockFlow WMS

StockFlow is a warehouse management system for a single company operating multiple warehouses. It covers purchasing and receiving, order fulfillment, stock transfers, and inventory counts, with an audit trail for stock movements.

This is a personal software engineering portfolio project. The local demo uses synthetic data, and no production release has been approved. See the [release status](docs/release/LOCAL_DEMO_ACCEPTANCE_REGISTER.md) for details.

## Engineering

- **Inventory:** Transactional posting, duplicate-request protection, and moving weighted-average valuation.
- **Access:** Role-based permissions and warehouse-level access controls.
- **Stack:** Java 21, Spring Boot, PostgreSQL, Flyway, React, and TypeScript. Tested with Testcontainers and Playwright.

## Getting started

- [Local setup](docs/guides/LOCAL_SETUP.md)
- [Backend architecture](backend/docs/ARCHITECTURE.md)
- [Documentation index](docs/README.md)
