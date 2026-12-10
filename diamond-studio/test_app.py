import base64
import io
import json
import unittest
from unittest.mock import MagicMock, patch

from PIL import Image

import app


ORIGIN = {"Origin": "http://127.0.0.1:5050"}


def image_file():
    data = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(data, format="PNG")
    data.seek(0)
    return data, "test.png"


def response_body(response, body):
    response.read1.side_effect = io.BytesIO(body).read1


class PhotoAnalysisTests(unittest.TestCase):
    def setUp(self):
        self.client = app.app.test_client()

    def post(self, data, headers=ORIGIN):
        return self.client.post(
            "/api/analyze-photos",
            base_url="http://127.0.0.1:5050",
            headers=headers,
            data=data,
        )

    def test_requires_origin_and_consent(self):
        with patch("app.http.client.HTTPSConnection") as connection:
            response = self.post({"hand": image_file(), "consent": "yes"}, headers={"Origin": "https://example.com"})
            self.assertEqual(response.status_code, 403)
            response = self.post({"hand": image_file()})
            self.assertEqual(response.status_code, 400)
            connection.assert_not_called()

    def test_missing_key_and_invalid_image(self):
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": ""}):
            self.assertEqual(self.post({"hand": image_file(), "consent": "yes"}).status_code, 503)
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            response = self.post({"hand": (io.BytesIO(b"not an image"), "fake.png"), "consent": "yes"})
            self.assertEqual(response.status_code, 400)

    def test_prepared_images_are_bounded_and_strip_metadata(self):
        data = io.BytesIO()
        image = Image.new("RGB", (1600, 1000), "blue")
        exif = Image.Exif()
        exif[270] = "private metadata"
        image.save(data, format="JPEG", exif=exif)
        data.seek(0)
        encoded = app.prepare_image(data)
        with Image.open(io.BytesIO(base64.b64decode(encoded))) as prepared:
            self.assertLessEqual(max(prepared.size), 512)
            self.assertEqual(prepared.format, "JPEG")
            self.assertFalse(prepared.getexif())

    @patch("app.http.client.HTTPSConnection")
    def test_three_images_are_sent_and_response_is_validated(self, connection):
        response = MagicMock()
        response.status = 200
        response_body(response, json.dumps({
            "choices": [{
                "finish_reason": "stop",
                "message": {"content": json.dumps({
                    "hand": "手部适合简洁戒指", "face": "可尝试耳饰",
                    "body": "穿搭简洁", "style": "minimal",
                    "design_scale": "delicate", "ring_shape": "elongated", "suggestion": "可尝试轻巧款式",
                })},
            }],
        }).encode("utf-8"))
        connection.return_value.getresponse.return_value = response
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "face": image_file(), "body": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(set(result.json), {"schema_version", "style", "design_scale", "ring_shape", "suggestion", "observations"})
        self.assertEqual(result.json["schema_version"], 1)
        self.assertEqual(result.json["style"], "minimal")
        self.assertEqual(result.json["design_scale"], "delicate")
        self.assertEqual(result.json["ring_shape"], "elongated")
        self.assertEqual(result.json["suggestion"], "可尝试轻巧款式")
        self.assertEqual(set(result.json["observations"]), {"hand", "face", "body"})
        args, kwargs = connection.return_value.request.call_args
        self.assertEqual(args[:2], ("POST", "/chat/completions"))
        payload = json.loads(kwargs["body"])
        self.assertEqual(payload["model"], "deepseek-flash")
        self.assertEqual(payload["thinking"], {"type": "disabled"})
        self.assertEqual(payload["response_format"], {"type": "json_object"})
        self.assertIn('"hand": "visible observation"', payload["messages"][0]["content"])
        self.assertEqual(sum(block["type"] == "image_url" for block in payload["messages"][1]["content"]), 3)
        self.assertTrue(all(block["image_url"]["detail"] == "low" for block in payload["messages"][1]["content"] if block["type"] == "image_url"))

    @patch("app.http.client.HTTPSConnection")
    def test_invalid_visual_recommendation_is_rejected(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps({
                "hand": "观察", "face": None, "body": None, "style": "unknown", "design_scale": "unexpected", "ring_shape": "round", "suggestion": "建议"
            })}}],
        }).encode("utf-8"))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            self.assertEqual(self.post({"hand": image_file(), "consent": "yes"}).status_code, 502)

    @patch("app.http.client.HTTPSConnection")
    def test_ring_shape_requires_hand_photo(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps({
                "hand": None, "face": "观察", "body": None, "style": "minimal", "design_scale": "delicate",
                "ring_shape": "round", "suggestion": "建议"
            })}}],
        }).encode("utf-8"))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            self.assertEqual(self.post({"face": image_file(), "consent": "yes"}).status_code, 502)

    @patch("app.http.client.HTTPSConnection")
    def test_face_only_accepts_unknown_ring_shape(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps({
                "hand": None, "face": "穿搭简洁", "body": None, "style": "minimal", "design_scale": "delicate",
                "ring_shape": "unknown", "suggestion": "可尝试轻巧款式"
            })}}],
        }).encode("utf-8"))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"face": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json["ring_shape"], "unknown")
        self.assertEqual(result.json["observations"], {"hand": None, "face": "穿搭简洁", "body": None})

    @patch("app.http.client.HTTPSConnection")
    def test_only_hand_photo_cannot_supply_clothing_style(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps({
                "hand": "观察", "face": None, "body": None, "style": "minimal",
                "design_scale": "delicate", "ring_shape": "round", "suggestion": "建议"
            })}}]
        }).encode("utf-8"))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 502)
        self.assertEqual(connection.call_count, 1)

    @patch("app.http.client.HTTPSConnection")
    def test_rejects_duplicate_extra_and_overlong_fields(self, connection):
        valid = {
            "hand": "观察", "face": None, "body": None, "style": "unknown",
            "design_scale": "delicate", "ring_shape": "round", "suggestion": "建议"
        }
        cases = [
            json.dumps(valid, ensure_ascii=False)[:-1] + ', "style": "bold"}',
            json.dumps({**valid, "extra": "unexpected"}),
            json.dumps({**valid, "hand": "长" * 61}, ensure_ascii=False),
            json.dumps({**valid, "suggestion": "长" * 61}, ensure_ascii=False),
        ]
        response = connection.return_value.getresponse.return_value
        response.status = 200
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            for content in cases:
                with self.subTest(content=content):
                    response_body(response, json.dumps({
                        "choices": [{"finish_reason": "stop", "message": {"content": content}}]
                    }).encode("utf-8"))
                    result = self.post({"hand": image_file(), "consent": "yes"})
                    self.assertEqual(result.status_code, 502)
        self.assertEqual(connection.call_count, len(cases))

    @patch("app.http.client.HTTPSConnection")
    def test_unuploaded_photo_fields_must_be_null(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps({
                "hand": "未上传也有描述", "face": "观察", "body": None, "style": "minimal",
                "design_scale": "delicate", "ring_shape": "unknown", "suggestion": "建议"
            })}}]
        }).encode("utf-8"))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"face": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 502)
        self.assertEqual(connection.call_count, 1)

    @patch("app.http.client.HTTPSConnection")
    def test_blank_json_is_retried_once(self, connection):
        def result(content):
            return json.dumps({"choices": [{"finish_reason": "stop", "message": {"content": content}}]}).encode("utf-8")

        valid = json.dumps({
            "hand": "可见手部轮廓", "face": None, "body": None, "style": "unknown",
            "design_scale": "unknown", "ring_shape": "unknown", "suggestion": "可按喜好选择"
        })
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read1.side_effect = [result("   "), b"", result(valid), b""]
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            self.assertEqual(self.post({"hand": image_file(), "consent": "yes"}).status_code, 200)
        self.assertEqual(connection.call_count, 2)

    @patch("app.http.client.HTTPSConnection")
    def test_blank_json_failure_is_bounded(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        body = b'{"choices":[{"finish_reason":"stop","message":{"content":" "}}]}'
        response.read1.side_effect = [body, b"", body, b""]
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 502)
        self.assertEqual(connection.call_count, 2)

    @patch("app.http.client.HTTPSConnection")
    def test_invalid_or_rejected_response_surfaces_error(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, b'{"choices":[{"finish_reason":"stop","message":{"content":"{}"}}]}')
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "consent": "yes"})
            self.assertEqual(result.status_code, 502)
            response.status = 401
            result = self.post({"hand": image_file(), "consent": "yes"})
            self.assertEqual(result.status_code, 502)
            self.assertIn("401", result.json["error"])

    @patch("app.http.client.HTTPSConnection")
    def test_truncated_or_non_utf8_response_is_not_retried(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        responses = [
            json.dumps({"choices": [{"finish_reason": "length", "message": {"content": "{}"}}]}).encode(),
            b"\xff",
        ]
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            for body in responses:
                response_body(response, body)
                result = self.post({"hand": image_file(), "consent": "yes"})
                self.assertEqual(result.status_code, 502)
        self.assertEqual(connection.call_count, len(responses))

    @patch("app.http.client.HTTPSConnection")
    def test_timeout_has_structured_error_without_retry(self, connection):
        connection.return_value.request.side_effect = TimeoutError("test timeout")
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 504)
        self.assertEqual(result.json["code"], "ANALYSIS_TIMEOUT")
        self.assertEqual(connection.call_count, 1)
        connection.return_value.close.assert_called_once()

    @patch("app.http.client.HTTPSConnection")
    def test_rate_limit_is_not_automatically_retried(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 429
        response_body(response, b"provider error")
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 429)
        self.assertEqual(result.json["code"], "RATE_LIMITED")
        self.assertEqual(connection.call_count, 1)
        self.assertNotIn("provider error", result.json["error"])

    @patch("app.http.client.HTTPSConnection")
    def test_oversized_response_is_rejected_without_retry(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, b" " * (32 * 1024 + 1))
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 502)
        self.assertEqual(result.json["code"], "INVALID_RESPONSE")
        self.assertEqual(connection.call_count, 1)

    @patch("app.http.client.HTTPSConnection")
    def test_unknown_photo_type_is_rejected_before_calling_provider(self, connection):
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "inventory": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 400)
        self.assertEqual(result.json["code"], "INVALID_UPLOAD")
        connection.assert_not_called()

    @patch("app.http.client.HTTPSConnection")
    def test_blank_retry_respects_remaining_budget(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        body = b'{"choices":[{"finish_reason":"stop","message":{"content":" "}}]}'
        now = [0.0]
        chunks = iter([body, b"", body])

        def read_chunk(_size):
            chunk = next(chunks)
            if chunk:
                now[0] = 34.0 if now[0] == 0 else 36.0
            return chunk

        response.read1.side_effect = read_chunk
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}), patch(
            "app.time.monotonic", side_effect=lambda: now[0]
        ):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 504)
        self.assertEqual(connection.call_count, 2)
        self.assertEqual(connection.call_args_list[1].kwargs["timeout"], 1.0)

    @patch("app.http.client.HTTPSConnection")
    def test_duplicate_outer_json_field_is_rejected(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response_body(response, b'{"choices":[],"choices":[]}')
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": "test-key"}):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 502)
        self.assertEqual(result.json["code"], "INVALID_RESPONSE")
        self.assertEqual(connection.call_count, 1)

    @patch("app.http.client.HTTPSConnection")
    def test_invalid_key_is_rejected_without_exposing_it(self, connection):
        key = "dummy-key\ninvalid"
        with patch.dict("os.environ", {"DEEPSEEK_API_KEY": key}):
            result = self.post({"hand": image_file(), "consent": "yes"})
        self.assertEqual(result.status_code, 503)
        self.assertEqual(result.json["code"], "INVALID_CONFIGURATION")
        self.assertNotIn("dummy-key", result.json["error"])
        connection.assert_not_called()


if __name__ == "__main__":
    unittest.main()
