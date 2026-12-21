"""One test per SDK operation; ids match ../expected-failures.json."""

import uuid

import pytest
from agentset import errors

case = pytest.mark.case


def _slug():
    return f"py-{uuid.uuid4().hex[:10]}"


@case("namespaces.list")
def test_namespaces_list(sdk, world):
    res = sdk.namespaces.list()
    assert world["namespaces"]["main"] in [ns.id for ns in res.data]


@case("namespaces.create")
def test_namespaces_create(sdk, world):
    slug = _slug()
    extra = {}
    if world["region"] == "eu":
        extra["vector_store_config"] = {
            "provider": "TURBOPUFFER",
            "api_key": "tpuf-e2e-key",
            "region": "aws-eu-central-1",
        }
    res = sdk.namespaces.create(name=f"SDK created {slug}", slug=slug, **extra)
    assert res.data.id.startswith("ns_")
    assert res.data.slug == slug
    assert res.data.organization_id == world["organizationId"]


@case("namespaces.get")
def test_namespaces_get(sdk_for, world):
    ns_id = world["namespaces"]["get"]
    res = sdk_for(ns_id).namespaces.get()
    assert res.data.id == ns_id
    assert res.data.name == "SDK get"


@case("namespaces.get_masked_config")
def test_namespaces_get_masked_config(sdk, sdk_for, world):
    """Namespace configs parse; apiKey stays a string."""
    ns_id = world["namespaces"]["byo"]
    got = sdk_for(ns_id).namespaces.get().data
    listed = next(ns for ns in sdk.namespaces.list().data if ns.id == ns_id)
    for ns in (got, listed):
        assert ns.vector_store_config.api_key == "••••5678"
        if world["region"] == "us":
            assert ns.embedding_config.api_key == "••••1234"


@case("namespaces.update")
def test_namespaces_update(sdk_for, world):
    ns_id = world["namespaces"]["update"]
    res = sdk_for(ns_id).namespaces.update(name="Renamed by SDK")
    assert res.data.id == ns_id
    assert res.data.name == "Renamed by SDK"


@case("namespaces.delete")
def test_namespaces_delete(sdk_for, world):
    sdk_for(world["namespaces"]["delete"]).namespaces.delete()


@case("namespace.warm_up")
def test_namespace_warm_up(sdk):
    res = sdk.namespace.warm_up()
    assert res.data.status is True


def _search_extra(world):
    # 0.7.1 always sends its default reranker, zeroentropy:zerank-2, which EU
    # does not offer (0.8.0's default is offered there)
    if world["region"] == "eu":
        return {"rerank_model": "cohere:rerank-v4.0-fast"}
    return {}


@case("search.semantic")
def test_search_semantic(sdk, world):
    res = sdk.search.execute(query=world["searchQuery"], rerank=False, **_search_extra(world))
    assert len(res.data) > 0
    assert 0 <= res.data[0].score <= 1


@case("search.keyword")
def test_search_keyword(sdk, world):
    res = sdk.search.execute(
        query=world["keywordQuery"], mode="keyword", rerank=False, **_search_extra(world)
    )
    assert [r.text for r in res.data] == ["Hosting a chat page on a custom domain"]


@case("ingest_jobs.list")
def test_ingest_jobs_list(sdk, world):
    res = sdk.ingest_jobs.list()
    assert world["jobs"]["done"] in [job.id for job in res.result.data]


@case("ingest_jobs.list_statuses")
def test_ingest_jobs_list_statuses(sdk, world):
    res = sdk.ingest_jobs.list(statuses=["COMPLETED", "FAILED"])
    ids = [job.id for job in res.result.data]
    assert world["jobs"]["done"] in ids
    assert world["jobs"]["failed"] in ids


@case("ingest_jobs.create")
def test_ingest_jobs_create(sdk):
    res = sdk.ingest_jobs.create(
        name="SDK job",
        payload={"type": "TEXT", "text": "Created through the Python SDK"},
    )
    assert res.data.id.startswith("job_")
    assert res.data.name == "SDK job"


@case("ingest_jobs.get")
def test_ingest_jobs_get(sdk, world):
    res = sdk.ingest_jobs.get(job_id=world["jobs"]["done"])
    assert res.data.id == world["jobs"]["done"]


@case("ingest_jobs.delete")
def test_ingest_jobs_delete(sdk, world):
    sdk.ingest_jobs.delete(job_id=world["jobs"]["delete"])


@case("ingest_jobs.re_ingest")
def test_ingest_jobs_re_ingest(sdk, world):
    res = sdk.ingest_jobs.re_ingest(job_id=world["jobs"]["done"])
    assert res.data.id == world["jobs"]["done"]


@case("documents.list")
def test_documents_list(sdk, world):
    res = sdk.documents.list()
    assert world["documents"]["done"] in [doc.id for doc in res.result.data]


@case("documents.get")
def test_documents_get(sdk, world):
    res = sdk.documents.get(document_id=world["documents"]["done"])
    assert res.data.id == world["documents"]["done"]


@case("documents.get_properties")
def test_documents_get_properties(sdk, world):
    res = sdk.documents.get(document_id=world["documents"]["file"])
    assert res.data.properties is not None
    assert res.data.properties.file_size == world["fileProperties"]["fileSize"]
    assert res.data.properties.mime_type == world["fileProperties"]["mimeType"]


@case("documents.delete")
def test_documents_delete(sdk, world):
    sdk.documents.delete(document_id=world["documents"]["delete"])


@case("documents.get_chunks_download_url")
def test_documents_chunks_url(sdk, world):
    res = sdk.documents.get_chunks_download_url(document_id=world["documents"]["done"])
    assert res.data.url.startswith("https://")


@case("documents.get_file_download_url")
def test_documents_file_url(sdk, world):
    res = sdk.documents.get_file_download_url(document_id=world["documents"]["file"])
    assert res.data.url.startswith("https://")


@case("uploads.create")
def test_uploads_create(sdk):
    res = sdk.uploads.create(file_name="notes.txt", content_type="text/plain", file_size=12)
    assert res.data.url.startswith("https://")
    assert res.data.key.endswith(".txt")


@case("uploads.create_batch")
def test_uploads_create_batch(sdk):
    files = [
        {"file_name": "a.txt", "content_type": "text/plain", "file_size": 1},
        {"file_name": "b.txt", "content_type": "text/plain", "file_size": 1},
    ]
    res = sdk.uploads.create_batch(files=files)
    assert len(res.data) == 2


@case("hosting.enable")
def test_hosting_enable(sdk, world):
    res = sdk.hosting.enable()
    assert res.data.namespace_id == world["namespaces"]["main"]


@case("hosting.get")
def test_hosting_get(sdk_for, world):
    ns_id = world["namespaces"]["hosted"]
    res = sdk_for(ns_id).hosting.get()
    assert res.data.namespace_id == ns_id


@case("hosting.update")
def test_hosting_update(sdk_for, world):
    res = sdk_for(world["namespaces"]["hosted"]).hosting.update(title="Updated by SDK")
    assert res.data.title == "Updated by SDK"


@case("hosting.delete")
def test_hosting_delete(sdk_for, world):
    sdk_for(world["namespaces"]["hostingDelete"]).hosting.delete()


@case("errors.unauthorized")
def test_errors_unauthorized(sdk_for):
    with pytest.raises(errors.UnauthorizedError):
        sdk_for(token="agentset_not_a_key").namespaces.list()


@case("errors.not_found")
def test_errors_not_found(sdk):
    with pytest.raises(errors.NotFoundError):
        sdk.documents.get(document_id="doc_missing")
