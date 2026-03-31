from __future__ import annotations

from collections import defaultdict
from io import BytesIO
from typing import Any, Dict, List, Literal, Tuple, cast

import pandas as pd
from mlxtend.frequent_patterns import apriori, association_rules, fpgrowth
from mlxtend.preprocessing import TransactionEncoder


ORDER_COLUMN_CANDIDATES = [
    "order_id",
    "invoice_no",
    "transaction_id",
    "receipt_id",
    "basket_id",
]

PRODUCT_COLUMN_CANDIDATES = [
    "product_name",
    "item_name",
    "product",
    "product_id",
    "item_id",
    "sku",
]


class DatasetValidationError(ValueError):
    """Raised when input data is missing required transaction columns."""


def read_csv_from_upload(content: bytes) -> pd.DataFrame:
    return pd.read_csv(BytesIO(content))


def _find_column_name(df: pd.DataFrame, candidates: List[str]) -> str | None:
    lowered = {col.lower().strip(): col for col in df.columns}
    for candidate in candidates:
        if candidate in lowered:
            return lowered[candidate]
    return None


def prepare_transactions(df: pd.DataFrame) -> Tuple[List[List[str]], pd.Series, int, str, str]:
    order_col = _find_column_name(df, ORDER_COLUMN_CANDIDATES)
    product_col = _find_column_name(df, PRODUCT_COLUMN_CANDIDATES)

    if order_col is None or product_col is None:
        raise DatasetValidationError(
            "CSV must include transaction and product columns. "
            "Supported transaction columns: order_id, invoice_no, transaction_id, receipt_id, basket_id. "
            "Supported product columns: product_name, item_name, product, product_id, item_id, sku."
        )

    normalized = df[[order_col, product_col]].copy()
    normalized[order_col] = normalized[order_col].astype(str).str.strip()
    normalized[product_col] = normalized[product_col].astype(str).str.strip()

    normalized = normalized[(normalized[order_col] != "") & (normalized[product_col] != "")]
    if normalized.empty:
        raise DatasetValidationError("CSV does not contain valid transaction rows after cleanup.")

    # Remove duplicate items within the same basket to avoid inflated support.
    normalized = normalized.drop_duplicates(subset=[order_col, product_col])

    baskets = normalized.groupby(order_col)[product_col].apply(list)
    transactions = baskets.tolist()
    if len(transactions) < 2:
        raise DatasetValidationError("Need at least 2 transactions to mine association rules.")

    product_frequency = normalized[product_col].value_counts()

    return transactions, product_frequency, baskets.shape[0], order_col, product_col


def build_dataset_diagnostics(df: pd.DataFrame, order_col: str, product_col: str) -> Dict[str, object]:
    total_rows = int(df.shape[0])

    if total_rows == 0:
        return {
            "total_rows": 0,
            "missing_order_rows": 0,
            "missing_product_rows": 0,
            "duplicate_order_product_rows": 0,
            "warnings": ["Dataset has no rows."],
        }

    work_df = df[[order_col, product_col]].copy()
    work_df[order_col] = work_df[order_col].astype(str).str.strip()
    work_df[product_col] = work_df[product_col].astype(str).str.strip()

    missing_order_rows = int((work_df[order_col] == "").sum())
    missing_product_rows = int((work_df[product_col] == "").sum())
    duplicate_rows = int(work_df.duplicated(subset=[order_col, product_col]).sum())

    warnings: List[str] = []
    if missing_order_rows / total_rows > 0.1:
        warnings.append("More than 10% of rows have missing transaction identifier.")
    if missing_product_rows / total_rows > 0.1:
        warnings.append("More than 10% of rows have missing product identifier.")
    if duplicate_rows / total_rows > 0.2:
        warnings.append("More than 20% of rows are duplicate order-product pairs.")

    return {
        "total_rows": total_rows,
        "missing_order_rows": missing_order_rows,
        "missing_product_rows": missing_product_rows,
        "duplicate_order_product_rows": duplicate_rows,
        "warnings": warnings,
    }


def mine_rules(
    transactions: List[List[str]],
    min_support: float,
    min_confidence: float,
    min_lift: float,
    algorithm: Literal["apriori", "fpgrowth"] = "apriori",
    max_rules: int = 1500,
) -> pd.DataFrame:
    encoder = TransactionEncoder()
    encoded = encoder.fit(transactions).transform(transactions, sparse=False)
    encoded_any = cast(Any, encoded)
    matrix_input = encoded_any.toarray() if hasattr(encoded_any, "toarray") else encoded_any
    matrix = pd.DataFrame(cast(Any, matrix_input), columns=encoder.columns_)

    if algorithm == "fpgrowth":
        itemsets = fpgrowth(matrix, min_support=min_support, use_colnames=True)
    else:
        itemsets = apriori(matrix, min_support=min_support, use_colnames=True)

    if itemsets.empty:
        return pd.DataFrame(columns=["antecedents", "consequents", "support", "confidence", "lift"])

    rules = association_rules(itemsets, metric="confidence", min_threshold=min_confidence)
    if rules.empty:
        return pd.DataFrame(columns=["antecedents", "consequents", "support", "confidence", "lift"])

    rules = rules[rules["lift"] >= min_lift]
    if rules.empty:
        return pd.DataFrame(columns=["antecedents", "consequents", "support", "confidence", "lift"])

    rules = rules.sort_values(["lift", "confidence", "support"], ascending=False).head(max_rules)

    result = rules[["antecedents", "consequents", "support", "confidence", "lift"]].copy()
    result["antecedents"] = result["antecedents"].apply(lambda x: ", ".join(sorted(list(x))))
    result["consequents"] = result["consequents"].apply(lambda x: ", ".join(sorted(list(x))))

    for metric_col in ["support", "confidence", "lift"]:
        result[metric_col] = result[metric_col].astype(float).round(6)

    return result.reset_index(drop=True)


def build_business_recommendations(rules_df: pd.DataFrame, top_n: int = 30) -> List[Dict[str, object]]:
    if rules_df.empty:
        return []

    recommendations: List[Dict[str, object]] = []

    for _, row in rules_df.iterrows():
        support = float(row["support"])
        confidence = float(row["confidence"])
        lift = float(row["lift"])
        impact_score = (lift * 45) + (confidence * 35) + (support * 20)

        if impact_score >= 120:
            priority = "High"
            recommendation_type = "Bundle Promotion"
        elif impact_score >= 80:
            priority = "Medium"
            recommendation_type = "Cross-sell Campaign"
        else:
            priority = "Low"
            recommendation_type = "Shelf Placement Hint"

        recommendations.append(
            {
                "antecedents": str(row["antecedents"]),
                "consequents": str(row["consequents"]),
                "support": round(support, 6),
                "confidence": round(confidence, 6),
                "lift": round(lift, 6),
                "impact_score": round(impact_score, 2),
                "priority": priority,
                "recommendation_type": recommendation_type,
                "action_title": f"Promote {row['consequents']} when basket has {row['antecedents']}",
            }
        )

    recommendations = sorted(
        recommendations,
        key=lambda item: (item["impact_score"], item["lift"], item["confidence"]),
        reverse=True,
    )

    return recommendations[:top_n]


def build_summary(total_receipts: int, product_frequency: pd.Series, rules_count: int) -> Dict[str, object]:
    top_5 = [
        {"name": str(name), "count": int(count)}
        for name, count in product_frequency.head(5).items()
    ]

    return {
        "total_receipts": int(total_receipts),
        "unique_products": int(product_frequency.shape[0]),
        "rules_found": int(rules_count),
        "top_products": top_5,
    }


def build_network_graph(rules_df: pd.DataFrame, max_nodes: int = 70, max_links: int = 250) -> Dict[str, List[Dict[str, object]]]:
    if rules_df.empty:
        return {"nodes": [], "links": []}

    node_score = defaultdict(float)
    links: Dict[Tuple[str, str], Dict[str, float]] = {}

    for _, row in rules_df.iterrows():
        antecedents = [item.strip() for item in str(row["antecedents"]).split(",") if item.strip()]
        consequents = [item.strip() for item in str(row["consequents"]).split(",") if item.strip()]
        support = float(row["support"])
        confidence = float(row["confidence"])
        lift = float(row["lift"])

        for src in antecedents:
            node_score[src] += support
        for dst in consequents:
            node_score[dst] += support

        for src in antecedents:
            for dst in consequents:
                if src == dst:
                    continue
                key = (src, dst)
                if key not in links:
                    links[key] = {
                        "lift": lift,
                        "confidence": confidence,
                        "support": support,
                        "weight": support,
                    }
                else:
                    links[key]["lift"] = max(links[key]["lift"], lift)
                    links[key]["confidence"] = max(links[key]["confidence"], confidence)
                    links[key]["support"] = max(links[key]["support"], support)
                    links[key]["weight"] += support

    ranked_nodes = sorted(node_score.items(), key=lambda x: x[1], reverse=True)[:max_nodes]
    selected = {name for name, _ in ranked_nodes}

    max_node_score = max((score for _, score in ranked_nodes), default=1.0)
    nodes = [
        {
            "id": name,
            "label": name,
            "size": round(10 + (score / max_node_score) * 26, 2),
            "score": round(score, 6),
        }
        for name, score in ranked_nodes
    ]

    filtered_links = []
    for (source, target), attrs in links.items():
        if source in selected and target in selected:
            filtered_links.append(
                {
                    "source": source,
                    "target": target,
                    "lift": round(attrs["lift"], 6),
                    "confidence": round(attrs["confidence"], 6),
                    "support": round(attrs["support"], 6),
                    "weight": round(attrs["weight"], 6),
                }
            )

    filtered_links = sorted(filtered_links, key=lambda item: (item["lift"], item["confidence"]), reverse=True)
    filtered_links = filtered_links[:max_links]

    return {"nodes": nodes, "links": filtered_links}
