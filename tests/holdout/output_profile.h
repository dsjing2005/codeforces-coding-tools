#pragma once
#include <string_view>
#include <unordered_set>

// The constrained Solver schema is a flat JSON object of string values.
// Count escaped bytes without storing any model text, including arbitrary keys.
inline JsonValue outputProfile(std::string_view text) {
    JsonValue out(Json::objectValue);
    out["bytes"]=static_cast<unsigned>(text.size());
    std::unordered_set<std::string_view> seen;
    unsigned repeats=0;
    for(size_t j=32;j<=text.size();++j)
        if(!seen.insert(text.substr(j-32,32)).second) ++repeats;
    out["duplicateWindows"]=repeats;
    out["windows"]=static_cast<unsigned>(seen.size()+repeats);
    size_t i=0;
    auto take=[&](char c){
        i=text.find_first_not_of(" \r\n\t",i);
        if(i>=text.size() || text[i]!=c) return false;
        ++i;
        return true;
    };
    out["last"]="unknown";
    out["stage"]="object";
    if(!take('{')) return out;
    do {
        out["stage"]="key";
        if(!take('"')) return out;
        const auto end=text.find('"',i);
        if(end==text.npos) return out;
        const auto name=text.substr(i,end-i);
        i=end+1;
        std::string field="unknown";
        for(auto key:{"missing","observation","algorithm","proof","time","space","code","boundaries"})
            if(name==key) field=key;
        out["last"]=field;
        out["stage"]="separator";
        if(!take(':') || !take('"')) return out;
        out["stage"]="value";
        const auto first=i;
        while(i<text.size() && text[i]!='"'){
            if(text[i]=='\\' && i+1<text.size()) ++i;
            ++i;
        }
        out["sizes"][field]=static_cast<unsigned>(i-first);
        if(i==text.size()) return out;
        ++i;
        out["stage"]="delimiter";
        if(take('}')){
            out["stage"]="closed";
            return out;
        }
    }while(take(','));
    return out;
}
