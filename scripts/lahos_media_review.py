"""Bounded metadata and quarantine SQL for offline LahosCTL maintenance."""
import json
import re

UUID=re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
STATES=("pending","standard","restricted","blocked","all")

class ReviewError(Exception):
    pass

def identifier(value):
    if not isinstance(value,str) or not UUID.fullmatch(value.lower()):
        raise ReviewError("Identificador UUID invalido.")
    return value.lower()

def review_sql(state="pending",limit=50):
    if state not in STATES or type(limit) is not int or not 1<=limit<=100:
        raise ReviewError("Filtro ou limite invalido.")
    where="" if state=="all" else " WHERE classification='"+state+"'"
    return ("SELECT COALESCE(json_agg(row_to_json(m)),'[]'::json) FROM "
            "(SELECT id,kind,state,classification,input_bytes AS \"inputBytes\","
            "output_bytes AS \"outputBytes\",created_at AS \"createdAt\",updated_at AS \"updatedAt\" "
            "FROM assets"+where+" ORDER BY created_at DESC,id DESC LIMIT "+str(limit)+") m;")

def history_sql(asset):
    asset=identifier(asset)
    return ("SELECT json_build_object('assetId','"+asset+"','classificationEvents',"
            "COALESCE((SELECT json_agg(row_to_json(e)) FROM (SELECT id,decision,reason,"
            "created_at AS \"createdAt\" FROM classification_events WHERE asset_id='"+asset+
            "' ORDER BY created_at DESC,id DESC LIMIT 100) e),'[]'::json),"
            "'quarantineEvents',COALESCE((SELECT json_agg(row_to_json(q)) FROM "
            "(SELECT id,reason,previous_classification AS \"previousClassification\","
            "created_at AS \"createdAt\" FROM quarantine_events WHERE asset_id='"+asset+
            "' ORDER BY created_at DESC,id DESC LIMIT 100) q),'[]'::json)) "
            "WHERE EXISTS(SELECT 1 FROM assets WHERE id='"+asset+"');")

def quarantine_sql(asset,operation,reason,confirm):
    asset=identifier(asset)
    operation=identifier(operation)
    if identifier(confirm)!=asset:
        raise ReviewError("Confirme o UUID exato do arquivo.")
    if not isinstance(reason,str) or not 10<=len(reason.strip())<=1000 or any(ord(c)<32 for c in reason):
        raise ReviewError("Justificativa de 10 a 1000 caracteres, sem controles.")
    # Encode arbitrary rationale as hex, avoiding interpolation of SQL syntax.
    encoded=reason.strip().encode("utf-8").hex()
    return ("SELECT quarantine_asset('"+operation+"'::uuid,'"+asset+
            "'::uuid,convert_from(decode('"+encoded+"','hex'),'UTF8'));")

def parse_result(raw):
    if not raw:
        raise ReviewError("Arquivo indisponivel.")
    try:
        return json.loads(raw)
    except (ValueError,TypeError) as exc:
        raise ReviewError("Resposta invalida do banco.") from exc
