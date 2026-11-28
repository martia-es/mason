import copy
from typing import Any

GOOD: dict[str, Any] = {
    "openapi": "3.1.0",
    "info": {"title": "Payments", "version": "1.0.0", "description": "Pay stuff"},
    "security": [{"apiKey": []}],
    "components": {
        "securitySchemes": {"apiKey": {"type": "apiKey", "in": "header", "name": "X-Key"}}
    },
    "paths": {
        "/payments": {
            "get": {
                "summary": "List payments",
                "operationId": "listPayments",
                "parameters": [{"name": "limit", "in": "query", "schema": {"type": "integer"}}],
                "responses": {
                    "200": {
                        "description": "ok",
                        "content": {
                            "application/json": {
                                "schema": {"type": "array", "items": {"type": "string"}}
                            }
                        },
                    },
                    "400": {"description": "bad"},
                },
            }
        }
    },
}

# válido como OpenAPI 3.1, pero con varios problemas de diseño
SLOPPY: dict[str, Any] = {
    "openapi": "3.1.0",
    "info": {"title": "Sloppy", "version": "0.1.0"},
    "paths": {
        "/things": {
            "get": {
                "operationId": "List_Things",
                "responses": {
                    "200": {
                        "description": "ok",
                        "content": {
                            "application/json": {
                                "schema": {"type": "array", "items": {"type": "string"}}
                            }
                        },
                    }
                },
            },
            "post": {
                "summary": "Create",
                "operationId": "createThing",
                "requestBody": {"content": {"application/json": {"schema": {"type": "object"}}}},
                "responses": {"201": {"description": "created"}},
            },
        }
    },
}


def good(version: str = "1.0.0") -> dict[str, Any]:
    c = copy.deepcopy(GOOD)
    c["info"]["version"] = version
    return c


RICH: dict[str, Any] = {
    "openapi": "3.1.0",
    "info": {"title": "Orders", "version": "2.0.0", "description": "Gestión de pedidos"},
    "servers": [{"url": "https://api.example.com/orders/"}],
    "tags": [{"name": "orders", "description": "Pedidos"}, {"name": "admin"}],
    "security": [{"bearer": []}],
    "components": {
        "securitySchemes": {
            "bearer": {"type": "http", "scheme": "bearer"},
            "key": {"type": "apiKey", "in": "query", "name": "api_key"},
            "basic": {"type": "http", "scheme": "basic"},
            "oauth": {
                "type": "oauth2",
                "flows": {
                    "clientCredentials": {
                        "tokenUrl": "https://auth.example.com/token",
                        "scopes": {"orders:read": "leer", "orders:write": "escribir"},
                    }
                },
            },
        },
        "schemas": {
            "Order": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": {"type": "string", "format": "uuid"},
                    "total": {"type": "number"},
                    "status": {"enum": ["new", "paid"]},
                    "created": {"type": "string", "format": "date-time"},
                    "items": {"type": "array", "items": {"$ref": "#/components/schemas/Item"}},
                },
            },
            "Item": {
                "type": "object",
                "properties": {"sku": {"type": "string"}, "qty": {"type": "integer"}},
            },
            "Node": {
                "type": "object",
                "properties": {"child": {"$ref": "#/components/schemas/Node"}},
            },
        },
    },
    "paths": {
        "/orders/{id}": {
            "parameters": [
                {"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}
            ],
            "get": {
                "tags": ["orders"],
                "summary": "Get order",
                "operationId": "getOrder",
                "responses": {
                    "200": {
                        "description": "ok",
                        "content": {
                            "application/json": {"schema": {"$ref": "#/components/schemas/Order"}}
                        },
                    },
                    "404": {"description": "not found"},
                },
            },
            "delete": {
                "tags": ["admin"],
                "deprecated": True,
                "summary": "Delete",
                "operationId": "deleteOrder",
                "security": [{"basic": []}],
                "responses": {"204": {"description": "deleted"}},
            },
        },
        "/orders": {
            "post": {
                "tags": ["orders"],
                "summary": "Create order",
                "operationId": "createOrder",
                "security": [{"key": []}, {"oauth": ["orders:write"]}],
                "parameters": [
                    {
                        "name": "dry_run",
                        "in": "query",
                        "required": True,
                        "schema": {"type": "boolean"},
                    }
                ],
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/Order"},
                            "example": {"id": "o'brien", "total": 9.5},
                        }
                    },
                },
                "responses": {
                    "201": {
                        "description": "created",
                        "content": {
                            "application/json": {"schema": {"$ref": "#/components/schemas/Order"}}
                        },
                    }
                },
            },
            "get": {
                "summary": "Public list",
                "operationId": "listOrders",
                "security": [],
                "responses": {"200": {"description": "ok"}},
            },
        },
    },
}


def evil() -> dict[str, Any]:
    c = copy.deepcopy(GOOD)
    xss = "<script>alert(1)</script>"
    c["info"]["title"] = xss
    c["info"]["description"] = xss
    op = c["paths"]["/payments"]["get"]
    op["summary"] = xss
    op["description"] = f"<img src=x onerror=alert(1)> {xss}"
    op["responses"]["200"]["content"]["application/json"]["example"] = [xss]
    return c
