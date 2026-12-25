#include "common.h"
#include "analysis.h"
#include "review_status.h"
#include "dashboard.h"
#include "practice.h"
#include "practice_progress.h"
#include "statement_service.h"
#include "problem_statement.h"
#include "statement_mirrors.h"
#include "sync.h"
#include "codeforces_client.h"
#include "cf_handle.h"

#include <algorithm>
#include <iostream>
#include <regex>
#include <trantor/utils/ConcurrentTaskQueue.h>
#include <windows.h>

namespace {

using Request = drogon::HttpRequestPtr;
using Reply = std::function<void(const drogon::HttpResponsePtr &)>;
using Handler = std::function<JsonValue(const Request &)>;

void replyWith(const Reply &reply, int status, const JsonValue &body) {
    auto response = drogon::HttpResponse::newHttpJsonResponse(body);
    response->setStatusCode(static_cast<drogon::HttpStatusCode>(status));
    response->addHeader("Cache-Control", "no-store");
    reply(response);
}

void replyError(const Reply &reply, int status, const std::string &message) {
    JsonValue body(Json::objectValue);
    body["error"] = message;
    replyWith(reply, status, body);
}

void route(const std::string &path, drogon::HttpMethod method,
           trantor::ConcurrentTaskQueue &work, int port, Handler handler, int status = 200) {
    const auto suffix = ":" + std::to_string(port);
    const auto loopback = "127.0.0.1" + suffix;
    const auto localhost = "localhost" + suffix;
    drogon::app().registerHandler(path,
        [&work, handler = std::move(handler), method, status, loopback, localhost]
        (const Request &req, Reply &&reply) {
            const auto &host = req->getHeader("host");
            const auto &origin = req->getHeader("origin");
            if ((host != loopback && host != localhost) ||
                (!origin.empty() && origin != "http://" + loopback && origin != "http://" + localhost)) {
                replyError(reply, 403, "请从本机网页访问");
                return;
            }
            if (method == drogon::Post && (!req->getJsonObject() || !req->getJsonObject()->isObject())) {
                replyError(reply, 400, "请求需要 JSON 对象");
                return;
            }
            if (work.getTaskCount() >= 16) {
                replyError(reply, 503, "本地服务繁忙，请稍后重试");
                return;
            }
            work.runTaskInQueue([req, reply = std::move(reply), handler, status] {
                try {
                    replyWith(reply, status, handler(req));
                } catch (const ApiError &error) {
                    replyError(reply, error.status, error.what());
                } catch (const drogon::orm::DrogonDbException &error) {
                    LOG_ERROR << error.base().what();
                    replyError(reply, 500, "本地数据库请求失败，请查看后端日志");
                } catch (const std::exception &error) {
                    LOG_ERROR << error.what();
                    replyError(reply, 500, "本地服务处理失败，请查看后端日志");
                }
            });
        }, {method});
}

std::int64_t parseId(const std::string &id, const char *error) {
    if (id.empty() || id.size() > 18 || id.find_first_not_of("0123456789") != std::string::npos) {
        throw ApiError(400, error);
    }
    return std::stoll(id);
}

std::int64_t parseSession(const std::string &id) {
    return parseId(id, "无效的练习组编号");
}

int parsePosition(const std::string &position) {
    if (position.size() != 1 || position[0] < '1' || position[0] > '4') {
        throw ApiError(400, "无效的练习位置");
    }
    return position[0] - '0';
}

JsonValue ok() {
    JsonValue body(Json::objectValue);
    body["ok"] = true;
    return body;
}

}  // namespace

int main(int argc, char **argv) {
    if (argc != 5 && argc != 6) {
        std::cerr << "Usage: cf_guide <web-port> <postgres-port> <web-root> <instance-id> [model-port]\n";
        return 2;
    }
    try {
        const int port = std::stoi(argv[1]);
        const int pgPort = std::stoi(argv[2]);
        const int modelPort = argc == 6 ? std::stoi(argv[5]) : 9081;
        const std::string instance = argv[4];
        char upstream[512];
        const auto originLength = GetEnvironmentVariableA("CF_API_ORIGIN", upstream, sizeof(upstream));
        const std::string origin = originLength > 0 && originLength < sizeof(upstream)
            ? upstream : "https://codeforces.com";

        auto database = Database::newPgClient("host=127.0.0.1 port=" + std::to_string(pgPort) +
            " dbname=postgres user=cf_guide connect_timeout=5 application_name=cf_guide", 2);
        database->setTimeout(10.0);
        auto &app = drogon::app();
        CodeforcesClient codeforces(app.getLoop(), origin);
        SyncRunner sync(*database, codeforces);
        std::vector<StatementMirror> mirrors;
        const bool localFixture = std::regex_match(origin, std::regex(R"(http://127\.0\.0\.1:[0-9]{1,5})"));
        if (origin == "https://codeforces.com") {
            const auto enabled = [](const char *name) {
                char setting[8]{};
                return GetEnvironmentVariableA(name, setting, sizeof(setting)) != 1 || setting[0] != '0';
            };
            if (enabled("CF_LUOGU_FALLBACK"))
                mirrors.push_back({"luogu", fetchLuoguPage, parseLuoguStatement});
            if (enabled("CF_CFDB_FALLBACK"))
                mirrors.push_back({"cfdb", fetchCfdbDocument, parseCfdbStatement});
        } else if (localFixture) {
            // Local fixtures must never cause a request to an external site.
            const auto fixture = [&codeforces](const std::string &prefix) {
                return [&codeforces, prefix](const std::string &key) {
                    const auto [result, response] = codeforces.fetchStatementPage(prefix + key);
                    if (result != drogon::ReqResult::Ok || !response) return MirrorResponse{};
                    return MirrorResponse{std::string(response->body()), static_cast<int>(response->statusCode())};
                };
            };
            mirrors.push_back({"luogu", fixture("/problem/CF"), parseLuoguStatement});
            mirrors.push_back({"cfdb", fixture("/cfdb/"), parseCfdbStatement});
        }
        StatementService statements(*database, [&](const std::string &path) {
            return codeforces.fetchStatementPage(path);
        }, std::move(mirrors));
        AnalysisRunner analysis(*database, statements, app.getLoop(), modelPort);
        trantor::ConcurrentTaskQueue work(2, "cf-http");
        trantor::ConcurrentTaskQueue statementWork(2, "cf-statement");

        route("/healthz", drogon::Get, work, port, [&](const Request &) {
            database->execSqlSync("SELECT 1 FROM profiles LIMIT 1");
            auto body = ok();
            body["instance"] = instance;
            body["modelPort"] = modelPort;
            return body;
        });
        route("/api/analytics", drogon::Get, work, port, [&](const Request &) {
            return queryJson(*database, "SELECT report FROM learning_analytics");
        });
        route("/api/training", drogon::Get, work, port, [&](const Request &request) {
            const auto run = request->getParameter("run");
            return queryJson(*database, "SELECT training_progress($1::bigint)",
                             run.empty() ? std::int64_t{0} : parseId(run, "无效的诊断编号"));
        });
        route("/api/records", drogon::Get, work, port, [&](const Request &request) {
            const auto page = request->getParameter("page");
            if (page.empty() || page.size() > 7 || page.find_first_not_of("0123456789") != std::string::npos ||
                std::stoi(page) < 1) {
                throw ApiError(400, "无效的页码");
            }
            const auto type = request->getParameter("type");
            return recordPage(*database, type, std::stoi(page), {
                request->getParameter("q"), request->getParameter("day"),
                request->getParameter(type == "reviews" || type == "backlog" ? "status" : "verdict"),
                request->getParameter("topic"), request->getParameter("sort"), request->getParameter("source")
            });
        });
        route("/api/dashboard", drogon::Get, work, port, [&](const Request &request) {
            // Read the worker first. It marks itself idle only after committing the
            // final scope, so a poll that observes completion reads the committed rows.
            auto job = sync.progress();
            const auto read = [&] {
                return dashboard(*database, request->getParameter("history") != "0",
                                 request->getParameter("coverage") != "0");
            };
            auto body = read();
            if (!job["running"].asBool()) {
                // An automatic sync may have started while the dashboard was being read.
                const auto &scopes = body["sync"];
                if (std::any_of(scopes.begin(), scopes.end(), [](const JsonValue &s) { return s["status"] == "running"; })) {
                    job = sync.progress();
                    if (!job["running"].asBool()) body = read();
                }
            }
            body["job"] = std::move(job);
            return body;
        });
        route("/api/coverage", drogon::Get, work, port, [&](const Request &) {
            return practiceCoverage(*database);
        });
        route("/api/review-model", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (body["action"] == "bind" && body["key"].isString()) {
                analysis.bindDeepSeek(body["key"].asString());
            } else if (body["action"] == "unbind") {
                analysis.unbindDeepSeek();
            } else {
                throw ApiError(400, "无效的复盘模型设置");
            }
            return ok();
        });
        route("/api/sources", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["key"].isString() || !body["secret"].isString()) {
                throw ApiError(400, "请输入 Codeforces API Key 和 Secret");
            }
            authorizeSources(*database, {body["key"].asString(), body["secret"].asString()});
            sync.request("", true, true);
            return ok();
        }, 202);
        route("/api/statement", drogon::Post, statementWork, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["id"].isString() || !body["position"].isInt() ||
                body["position"].asInt()<1 || body["position"].asInt()>4 || body.size()!=2)
                throw ApiError(400, "请指定练习组和题目位置");
            return statements.check(parseSession(body["id"].asString()), body["position"].asInt());
        });
        route("/api/assist", drogon::Get, work, port, [&](const Request &request) {
            return analysis.assistStatus(parseSession(request->getParameter("id")),
                                         parsePosition(request->getParameter("position")));
        });
        route("/api/assist", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["id"].isString() || !body["position"].isInt() ||
                body["position"].asInt()<1 || body["position"].asInt()>4)
                throw ApiError(400, "无效的练习位置");
            return analysis.assist(parseSession(body["id"].asString()), body["position"].asInt(), body);
        }, 202);
        route("/api/assist/cancel", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["id"].isString() || !body["position"].isInt() || !body["run"].isString() ||
                body["position"].asInt()<1 || body["position"].asInt()>4)
                throw ApiError(400, "无效的解题辅助任务");
            return analysis.cancelAssist(parseSession(body["id"].asString()), body["position"].asInt(),
                                         parseId(body["run"].asString(), "无效的解题辅助任务编号"));
        });
        route("/api/review", drogon::Get, work, port, [&](const Request &request) {
            return review::status(*database, statements, parseSession(request->getParameter("id")),
                                   parsePosition(request->getParameter("position")),
                                   request->getParameter("pendingAttempt"));
        });
        route("/api/review/focus", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["id"].isString() || !body["position"].isInt() || body["position"].asInt()<1 ||
                body["position"].asInt()>4 || !body["run"].isString() || !body["revision"].isInt() ||
                body["dismiss"] != true || body.isMember("topic") || body.isMember("skill")) {
                throw ApiError(400, "仅可停止后续补练。要更正诊断，请补充想法并重新分析。");
            }
            return analysis.dismissFocus(parseSession(body["id"].asString()), body["position"].asInt(),
                parseId(body["run"].asString(), "无效的复盘编号"), body["revision"].asInt());
        });
        route("/api/review/cancel", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["id"].isString() || !body["position"].isInt() ||
                body["position"].asInt()<1 || body["position"].asInt()>4 || !body["attempt"].isString()) {
                throw ApiError(400, "无效的复盘任务");
            }
            return analysis.cancel(parseSession(body["id"].asString()), body["position"].asInt(),
                                   parseId(body["attempt"].asString(), "无效的复盘任务编号"));
        });
        route("/api/review/source", drogon::Get, work, port, [&](const Request &request) {
            return review::reviewSource(*database, parseSession(request->getParameter("id")),
                parsePosition(request->getParameter("position")),
                parseId(request->getParameter("submission"), "无效的提交编号"));
        });
        route("/api/review", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["id"].isString() || !body["position"].isInt() ||
                !body["action"].isString() || !body["text"].isString() ||
                (body.isMember("reflection") && !body["reflection"].isString()) ||
                (body.isMember("answerStatement") && !body["answerStatement"].isString()) ||
                (body.isMember("expected") && !body["expected"].isObject())) {
                throw ApiError(400, "无效的复盘请求");
            }
            const auto reflection = body.isMember("reflection")
                ? std::optional<std::string>(body["reflection"].asString()) : std::nullopt;
            return analysis.request(parseSession(body["id"].asString()), body["position"].asInt(),
                                    body["action"].asString(), body["text"].asString(), reflection, body["expected"],
                                    body.isMember("answerStatement") ? std::optional(body["answerStatement"].asString())
                                                                      : std::nullopt);
        }, 202);
        route("/api/contests", drogon::Get, work, port, [&](const Request &) {
            return sync.contests();
        });
        route("/api/contests", drogon::Post, work, port, [&](const Request &) {
            return sync.contests(true);
        }, 202);
        route("/api/bind", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            const auto value = body["handle"];
            if (!value.isString() || !validHandle(value.asString())) {
                throw ApiError(400, "请输入有效的 Codeforces handle");
            }
            sync.request(value.asString(), true);
            return ok();
        }, 202);
        route("/api/sync", drogon::Post, work, port, [&](const Request &) {
            sync.request("", true);
            return ok();
        }, 202);
        route("/api/practice", drogon::Get, work, port, [&](const Request &request) {
            auto session = practiceSession(*database, parseSession(request->getParameter("id")));
            if (session.isNull()) {
                throw ApiError(404, "没有找到这组练习");
            }
            return session;
        });
        route("/api/practice", drogon::Post, work, port, [&](const Request &) {
            return makePractice(*database);
        });
        route("/api/practice/action", drogon::Post, work, port, [&](const Request &request) {
            const auto &body = *request->getJsonObject();
            if (!body["id"].isString() || !body["action"].isString() ||
                (!body["position"].isNull() && !body["position"].isInt()) ||
                (!body["expectLast"].isNull() && !body["expectLast"].isBool()) ||
                (body["action"].asString() == "reflection" && !body["reflection"].isString())) {
                throw ApiError(400, "无效的练习操作");
            }
            const auto action = body["action"].asString();
            return updatePractice(*database, parseSession(body["id"].asString()), body["position"].asInt(),
                                  action, action == "reflection" ? body["reflection"].asString() : "",
                                  body["expectLast"].isBool() ? std::optional{body["expectLast"].asBool()} : std::nullopt);
        });

        app.registerBeginningAdvice([&] {
            sync.recover();
            analysis.recover();
            // The loopback fixture drives each sync explicitly and verifies every page request.
            if (!localFixture) app.getLoop()->runEvery(60.0, [&] { sync.request("", false); });
        });
        app.setDocumentRoot(argv[3]).setThreadNum(2).setClientMaxBodySize(64 * 1024)
            .addListener("127.0.0.1", static_cast<uint16_t>(port)).run();
    } catch (const std::exception &error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
