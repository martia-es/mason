import secrets
from datetime import UTC, datetime
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

from catalog.adapters.inbound.http.dependencies import current_principal
from catalog.adapters.inbound.http.dependencies import use_cases as _c
from catalog.adapters.inbound.http.schemas import (
    ConsumerTestCaseRequest,
    ConsumerTestCaseResponse,
)
from catalog.application.errors import ApiNotFound, DraftNotFound, VersionNotFound
from catalog.domain.entities.consumer_test_case import ConsumerTestCase
from catalog.domain.entities.principal import Principal
from catalog.domain.services.hashing import contract_sha256
from catalog.domain.services.operations import extract_operations

router = APIRouter(tags=["consumer tests"])
Who = Annotated[Principal, Depends(current_principal)]


class ConsumerTestSampleResponse(BaseModel):
    sample_id: str | None
    cases: list[ConsumerTestCaseResponse]


def _response(case: ConsumerTestCase) -> ConsumerTestCaseResponse:
    return ConsumerTestCaseResponse(
        id=case.id,
        submitted_by=case.submitted_by,
        method=case.method,
        path=case.path,
        request=case.request,
        expected_status=case.expected_status,
        expected_body=case.expected_body,
        approved=case.approved,
        created_at=case.created_at,
    )


@router.post(
    "/apis/{slug}/consumer-tests",
    status_code=status.HTTP_201_CREATED,
    response_model=ConsumerTestCaseResponse,
)
def submit_consumer_test(
    slug: str, body: ConsumerTestCaseRequest, request: Request, who: Who
) -> ConsumerTestCaseResponse:
    try:
        api = _c(request).access.require_api_visible(who, slug)
        published = [
            v for v in _c(request).list_versions.execute(slug)
            if v.lifecycle.value in {"published", "deprecated"}
        ]
        if not published:
            raise HTTPException(status.HTTP_409_CONFLICT, "API has no published version")
        operations = {
            (op.method, op.path)
            for v in published
            for op in extract_operations(v.contract)
        }
        method = body.method.upper()
        if (method, body.path) not in operations:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "The method and path must exist in a published API version",
            )
        case = ConsumerTestCase(
            id=str(uuid4()),
            api_slug=slug,
            submitted_by=who.subject,
            method=method,
            path=body.path,
            request={
                "path_params": body.path_params,
                "query": body.query,
                "body": body.body,
            },
            expected_status=body.expected_status,
            expected_body=body.expected_body,
            created_at=datetime.now(UTC),
        )
        _c(request).consumer_test_cases.add(case)
        _c(request).consumer_test_reviews.submitted(who, api, case)
        return _response(case)
    except ApiNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "API not found") from e


@router.get("/apis/{slug}/consumer-tests", response_model=list[ConsumerTestCaseResponse])
def list_consumer_tests(slug: str, request: Request, who: Who) -> list[ConsumerTestCaseResponse]:
    access = _c(request).access
    api = access.require_api_visible(who, slug)
    cases = _c(request).consumer_test_cases.list_for_api(slug)
    if not access.is_team_member(who, api.owner_team_id):
        cases = [c for c in cases if c.submitted_by == who.subject]
    return [_response(c) for c in cases]


@router.post("/apis/{slug}/consumer-tests/{case_id}/approve", response_model=ConsumerTestCaseResponse)
def approve_consumer_test(
    slug: str, case_id: str, request: Request, who: Who
) -> ConsumerTestCaseResponse:
    _c(request).access.require_api_writer(who, slug)
    case = _c(request).consumer_test_cases.get(case_id)
    if case is None or case.api_slug != slug:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Consumer test not found")
    case.approved = True
    _c(request).consumer_test_cases.save(case)
    return _response(case)


@router.delete("/apis/{slug}/consumer-tests/{case_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_consumer_test(slug: str, case_id: str, request: Request, who: Who) -> None:
    access = _c(request).access
    case = _c(request).consumer_test_cases.get(case_id)
    if case is None or case.api_slug != slug:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Consumer test not found")
    if case.submitted_by != who.subject:
        access.require_api_writer(who, slug)
    _c(request).consumer_test_cases.delete(case_id)


@router.get(
    "/apis/{slug}/versions/{version}/consumer-tests/sample",
    response_model=ConsumerTestSampleResponse,
)
def sample_consumer_tests(
    slug: str,
    version: str,
    request: Request,
    who: Who,
) -> ConsumerTestSampleResponse:
    try:
        _c(request).access.require_api_writer(who, slug)
        target = _c(request).get_version.execute(slug, version)
        return _sample(request, slug, version, target.contract_sha256)
    except VersionNotFound as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found") from e


@router.get(
    "/apis/{slug}/drafts/{draft_id}/consumer-tests/sample",
    response_model=ConsumerTestSampleResponse,
)
def sample_draft_consumer_tests(
    slug: str, draft_id: str, request: Request, who: Who
) -> ConsumerTestSampleResponse:
    _c(request).access.require_api_writer(who, slug)
    try:
        draft = _c(request).get_draft.execute(slug, draft_id).draft
    except (ApiNotFound, DraftNotFound) as e:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Draft not found") from e
    contract_version = str(draft.contract.get("info", {}).get("version", ""))
    if not contract_version:
        raise HTTPException(status.HTTP_409_CONFLICT, "Draft contract needs info.version")
    return _sample(request, slug, contract_version, contract_sha256(draft.contract))


def _sample(
    request: Request, slug: str, version: str, contract_hash: str
) -> ConsumerTestSampleResponse:
    approved = _c(request).consumer_test_cases.list_for_api(slug, approved_only=True)
    chosen = secrets.SystemRandom().sample(approved, min(20, len(approved)))
    sample = (
        _c(request).consumer_test_cases.create_sample(
            slug, version, contract_hash, [case.id for case in chosen]
        )
        if chosen
        else None
    )
    return ConsumerTestSampleResponse(
        sample_id=sample.id if sample else None,
        cases=[_response(c) for c in chosen],
    )
